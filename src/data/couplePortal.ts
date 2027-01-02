/**
 * Lapisan API Portal Pengantin (`couple`), manajemen akun pengantin oleh Admin,
 * dan antrean Pengajuan Merge Tamu (`guest_merge_requests`).
 */
import { getSupabase } from '../lib/supabase'
import { parseEdgeFunctionError } from '../lib/edgeError'
import { parseAdminIdentifier } from '../lib/adminIdentity'
import { isValidCouplePin, normalizeIndonesianPhone } from '../lib/phone'
import { normalizePortalSlug } from '../lib/coupleRouting'
import { normalizeGuestSessionScope } from '../lib/guestSession'
import { clampGuestHeadcount, normalizePhoneTo628 } from '../lib/qrPipeline'
import type { MergeResolutionItem } from '../lib/guestDuplicate'
import {
  buildGuests,
  fetchAllPages,
  fetchMediaRetentionPolicy,
  mapCategory,
  mapEvent,
  mapTier,
} from './queries'
import { mapWishRow } from './wishes'
import type {
  CoupleAccountSummary,
  EventRecord,
  EventWish,
  Guest,
  GuestCategory,
  GuestMergeRequest,
  GuestMergeRequestRowPayload,
  GuestMergeRequestStatus,
  GuestMergeSummary,
  GuestTier,
  InvitationConfig,
  InvitationVideoMode,
  MediaRetentionPolicy,
} from './types'
import {
  DEFAULT_INVITATION_ENTITLEMENTS,
  DEFAULT_TEMPLATE_CATALOG,
  isValidTemplateId,
  type InvitationEntitlements,
  type InvitationTemplateCatalogEntry,
  type InvitationTemplateId,
  type InvitationTemplateRequest,
  type InvitationTemplateRequestStatus,
} from '../features/invitation/schema'
import {
  buildRevisionSnapshotPayload,
  DEFAULT_REVISION_LABEL,
  mapInvitationRevisionRow,
  MAX_INVITATION_REVISIONS,
  type InvitationRevision,
} from '../features/invitation/revisions'
import {
  resolveEventEntitlements,
  resolveEventPackagePreset,
  type EventEntitlements,
  type PackagePreset,
} from '../lib/entitlements'
import type { AlbumConfig, AlbumPhoto } from '../features/album/types'

type Raw = Record<string, unknown>

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)
const num = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : Number(v ?? fallback) || fallback

const REQUEST_TIMEOUT_MS = 12_000

async function invokeWithTimeout<T>(promise: Promise<T>, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error('timeout')), timeoutMs)
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
  }
}

export type PortalApiResult<T> = { ok: true; data: T } | { ok: false; message: string }

// =============================================================================
//  INFO PUBLIK & LOGIN PORTAL PENGANTIN
// =============================================================================

export interface CouplePortalPublicInfo {
  eventId: string
  eventName: string
  coupleNames: string | null
  eventDate: string | null
  portalSlug: string
  eventStatus: 'aktif' | 'arsip'
  isPurged: boolean
  hasCoupleAccount: boolean
  coupleActive: boolean
  packagePreset: PackagePreset
  entitlements: EventEntitlements
}

export async function fetchCouplePortalPublicInfo(
  rawSlug: string,
): Promise<PortalApiResult<CouplePortalPublicInfo>> {
  const slug = normalizePortalSlug(rawSlug)
  if (!slug) {
    return { ok: false, message: 'Portal pengantin tidak ditemukan.' }
  }
  try {
    const { data, error } = await getSupabase().rpc('fetch_couple_portal_public_info', {
      p_slug: slug,
    })
    if (error) {
      return { ok: false, message: 'Gagal memuat informasi portal pengantin.' }
    }
    const root = (data ?? {}) as Raw
    if (!root.ok) {
      return { ok: false, message: 'Portal pengantin tidak ditemukan.' }
    }
    const entitlements = resolveEventEntitlements({
      package_preset: root.package_preset,
      entitlements: root.entitlements,
    })
    const packagePreset = resolveEventPackagePreset({
      package_preset: root.package_preset,
      entitlements,
    })

    return {
      ok: true,
      data: {
        eventId: str(root.event_id),
        eventName: str(root.event_name),
        coupleNames:
          typeof root.couple_names === 'string' && root.couple_names.trim()
            ? root.couple_names.trim()
            : null,
        eventDate:
          typeof root.event_date === 'string' && root.event_date.trim()
            ? root.event_date.trim()
            : null,
        portalSlug: str(root.portal_slug, slug),
        eventStatus: root.event_status === 'arsip' ? 'arsip' : 'aktif',
        isPurged: Boolean(root.is_purged),
        hasCoupleAccount: Boolean(root.has_couple_account),
        coupleActive: Boolean(root.couple_active),
        packagePreset,
        entitlements,
      },
    }
  } catch {
    return { ok: false, message: 'Koneksi terganggu. Periksa jaringan lalu coba lagi.' }
  }
}

/**
 * Masuk Portal Pengantin menggunakan Nomor HP + PIN melalui Edge Function `couple-pin-login`.
 * Email internal tidak pernah dikirim ke atau diketahui oleh peramban.
 */
export async function signInCoupleWithPin(params: {
  eventSlug: string
  phone: string
  pin: string
}): Promise<{ ok: boolean; message?: string }> {
  const eventSlug = normalizePortalSlug(params.eventSlug)
  const normalizedPhone = normalizeIndonesianPhone(params.phone)
  const cleanPin = params.pin.trim()

  if (!eventSlug) {
    return { ok: false, message: 'Alamat portal pengantin tidak valid.' }
  }
  if (!normalizedPhone) {
    return { ok: false, message: 'Masukkan nomor HP Indonesia yang valid (contoh: 0812-3456-7890).' }
  }
  if (!cleanPin || cleanPin.length < 6) {
    return { ok: false, message: 'Masukkan PIN masuk 6 digit dari Wedding Organizer Anda.' }
  }

  const supabase = getSupabase()
  let data: unknown
  let error: unknown
  try {
    const res = await invokeWithTimeout(
      supabase.functions.invoke('couple-pin-login', {
        body: {
          event_slug: eventSlug,
          phone: normalizedPhone,
          pin: cleanPin,
        },
      }),
    )
    data = res.data
    error = res.error
  } catch (err) {
    const isTimeout = err instanceof Error && err.message === 'timeout'
    return {
      ok: false,
      message: isTimeout
        ? 'Server tidak merespons tepat waktu. Periksa koneksi internet lalu coba lagi.'
        : 'Gagal menghubungi server. Periksa koneksi internet lalu coba lagi.',
    }
  }

  if (error) {
    const parsedErr = await parseEdgeFunctionError(error)
    if (parsedErr.isNetworkError) {
      return { ok: false, message: 'Gagal menghubungi server. Periksa sambungan internet lalu coba lagi.' }
    }
    if (parsedErr.status === 429) {
      return {
        ok: false,
        message: parsedErr.message ?? 'Terlalu banyak percobaan masuk. Tunggu beberapa menit lalu coba lagi.',
      }
    }
    return {
      ok: false,
      message: parsedErr.message ?? 'Nomor HP atau PIN salah.',
    }
  }

  const payload = (data ?? {}) as {
    session?: { access_token?: string; refresh_token?: string }
    access_token?: string
    refresh_token?: string
  }
  const accessToken = payload.session?.access_token ?? payload.access_token
  const refreshToken = payload.session?.refresh_token ?? payload.refresh_token

  if (!accessToken || !refreshToken) {
    return { ok: false, message: 'Respons server tidak lengkap. Silakan coba lagi.' }
  }

  const { error: sessionErr } = await supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  })
  if (sessionErr) {
    return { ok: false, message: sessionErr.message }
  }

  return { ok: true }
}

/** Mengubah PIN masuk sendiri oleh pengantin yang sedang terautentikasi di Portal Pengantin. */
export async function updateOwnCouplePin(newPin: string): Promise<PortalApiResult<null>> {
  const clean = newPin.trim()
  if (!isValidCouplePin(clean)) {
    return { ok: false, message: 'PIN baru harus terdiri dari tepat 6 digit angka.' }
  }
  try {
    const { error } = await getSupabase().auth.updateUser({ password: clean })
    if (error) {
      return { ok: false, message: error.message || 'Gagal mengubah PIN masuk.' }
    }
    return { ok: true, data: null }
  } catch {
    return { ok: false, message: 'Koneksi terganggu saat mengubah PIN.' }
  }
}

export async function signInCouple(params: {
  slug: string
  identifier: string
  password: string
}): Promise<{ ok: boolean; message?: string }> {
  const slug = normalizePortalSlug(params.slug)
  const parsed = parseAdminIdentifier(params.identifier)
  if (!slug) return { ok: false, message: 'Alamat portal pengantin tidak valid.' }
  if (parsed.kind === 'invalid') {
    return { ok: false, message: 'Masukkan email atau nomor HP Indonesia yang valid.' }
  }
  if (!params.password) {
    return { ok: false, message: 'Kata sandi wajib diisi.' }
  }

  const supabase = getSupabase()
  let data: unknown
  let error: unknown
  try {
    const res = await invokeWithTimeout(
      supabase.functions.invoke('couple-login', {
        body: {
          slug,
          identifier: parsed.kind === 'email' ? parsed.email : parsed.phone,
          password: params.password,
        },
      }),
    )
    data = res.data
    error = res.error
  } catch (err) {
    const isTimeout = err instanceof Error && err.message === 'timeout'
    return {
      ok: false,
      message: isTimeout
        ? 'Server tidak merespons tepat waktu. Periksa koneksi internet lalu coba lagi.'
        : 'Gagal menghubungi server. Periksa koneksi internet lalu coba lagi.',
    }
  }

  if (error) {
    const parsedErr = await parseEdgeFunctionError(error)
    if (parsedErr.isNetworkError) {
      return { ok: false, message: 'Gagal menghubungi server. Periksa sambungan internet lalu coba lagi.' }
    }
    return {
      ok: false,
      message: parsedErr.message ?? 'Email/Nomor HP atau kata sandi salah.',
    }
  }

  const payload = (data ?? {}) as { access_token?: string; refresh_token?: string }
  if (!payload.access_token || !payload.refresh_token) {
    return { ok: false, message: 'Respons server tidak lengkap. Silakan coba lagi.' }
  }

  const { error: sessionErr } = await supabase.auth.setSession({
    access_token: payload.access_token,
    refresh_token: payload.refresh_token,
  })
  if (sessionErr) {
    return { ok: false, message: sessionErr.message }
  }

  return { ok: true }
}

/** Membaca slug portal milik acara pengantin yang sedang login (untuk tombol kembali). */
export async function resolveOwnCouplePortalSlug(eventId: string): Promise<string | null> {
  if (!eventId) return null
  try {
    const { data, error } = await getSupabase()
      .from('events')
      .select('portal_slug')
      .eq('id', eventId)
      .maybeSingle()
    if (error || !data) return null
    const slug = typeof data.portal_slug === 'string' ? data.portal_slug.trim() : ''
    return slug || null
  } catch {
    return null
  }
}

// =============================================================================
//  PEMETAAN MERGE REQUEST & AKUN PENGANTIN
// =============================================================================

function mapMergeRow(raw: Raw, idx: number): GuestMergeRequestRowPayload {
  return {
    clientRowId: str(raw.clientRowId, `row-${idx + 1}`),
    targetGuestId:
      typeof raw.targetGuestId === 'string' && raw.targetGuestId.trim()
        ? raw.targetGuestId.trim()
        : null,
    action: raw.action === 'delete' ? 'delete' : raw.action === 'update' ? 'update' : 'add',
    name: str(raw.name),
    title: str(raw.title),
    pax: Math.max(1, Math.min(999, Math.round(num(raw.pax, 1)))),
    category: str(raw.category),
    tier: str(raw.tier),
    phoneWa: str(raw.phoneWa),
    sessionScope: normalizeGuestSessionScope(raw.sessionScope ?? raw.session_scope),
  }
}

function mapMergeStatus(v: unknown): GuestMergeRequestStatus {
  if (v === 'merged' || v === 'rejected') return v
  return 'pending'
}

export function mapMergeRequest(raw: Raw): GuestMergeRequest {
  const rawRows = Array.isArray(raw.rows) ? (raw.rows as Raw[]) : []
  const rawSummary =
    raw.merge_summary && typeof raw.merge_summary === 'object'
      ? (raw.merge_summary as Raw)
      : null
  const mergeSummary: GuestMergeSummary | null = rawSummary
    ? {
        inserted: rawSummary.inserted !== undefined ? num(rawSummary.inserted) : undefined,
        updated: rawSummary.updated !== undefined ? num(rawSummary.updated) : undefined,
        deleted: rawSummary.deleted !== undefined ? num(rawSummary.deleted) : undefined,
        skipped: rawSummary.skipped !== undefined ? num(rawSummary.skipped) : undefined,
        reason: typeof rawSummary.reason === 'string' ? rawSummary.reason : null,
      }
    : null

  return {
    id: str(raw.id),
    eventId: str(raw.event_id),
    submittedBy: str(raw.submitted_by),
    status: mapMergeStatus(raw.status),
    note: typeof raw.note === 'string' && raw.note.trim() ? raw.note.trim() : null,
    rows: rawRows.map((r, i) => mapMergeRow(r, i)),
    mergeSummary,
    createdAt: str(raw.created_at),
    reviewedAt:
      typeof raw.reviewed_at === 'string' && raw.reviewed_at.trim() ? raw.reviewed_at : null,
    reviewedBy:
      typeof raw.reviewed_by === 'string' && raw.reviewed_by.trim() ? raw.reviewed_by : null,
  }
}

function mapCoupleAccount(raw: Raw): CoupleAccountSummary {
  return {
    id: str(raw.id),
    eventId: str(raw.event_id),
    contactEmail:
      typeof raw.contact_email === 'string' && raw.contact_email.trim()
        ? raw.contact_email.trim()
        : null,
    phone: typeof raw.phone === 'string' && raw.phone.trim() ? raw.phone.trim() : null,
    displayName: str(raw.display_name),
    active: raw.active !== false,
    updatedAt: str(raw.updated_at),
  }
}

function mapCoupleAlbumPhoto(raw: Raw): AlbumPhoto {
  const joined =
    raw.album_participants && typeof raw.album_participants === 'object'
      ? (raw.album_participants as Raw)
      : null
  return {
    id: str(raw.id),
    eventId: str(raw.event_id),
    participantId: str(raw.participant_id),
    participantName:
      (joined ? str(joined.display_name) : '') || str(raw.participant_name) || 'Tamu',
    storagePath: str(raw.storage_path),
    thumbPath: str(raw.thumb_path),
    filterUsed:
      raw.filter_used === 'warm' || raw.filter_used === 'mono' || raw.filter_used === 'night'
        ? raw.filter_used
        : 'original',
    width: Math.max(1, Math.round(num(raw.width, 1))),
    height: Math.max(1, Math.round(num(raw.height, 1))),
    sizeBytes: Math.max(0, Math.round(num(raw.size_bytes, 0))),
    isHidden: Boolean(raw.is_hidden),
    moderationStatus: 'approved',
    moderatedAt:
      typeof raw.moderated_at === 'string' && raw.moderated_at.trim() ? raw.moderated_at : null,
    createdAt: str(raw.created_at),
  }
}

function mapCoupleAlbumConfig(raw: Raw): AlbumConfig {
  return {
    eventId: str(raw.event_id),
    slug: str(raw.slug),
    coverPath:
      typeof raw.cover_path === 'string' && raw.cover_path.trim() ? raw.cover_path.trim() : null,
    revealMode: raw.reveal_mode === 'live' ? 'live' : 'scheduled',
    revealAt: typeof raw.reveal_at === 'string' && raw.reveal_at.trim() ? raw.reveal_at : null,
    maxPhotosPerGuest: Math.max(1, Math.min(200, Math.round(num(raw.max_photos_per_guest, 20)))),
    defaultFilter:
      raw.default_filter === 'warm' || raw.default_filter === 'mono' || raw.default_filter === 'night'
        ? raw.default_filter
        : 'original',
    guestCanViewAll: raw.guest_can_view_all !== false,
    createdAt: str(raw.created_at),
    updatedAt: str(raw.updated_at),
  }
}

// =============================================================================
//  WORKSPACE DATA UNTUK COUPLE PORTAL
// =============================================================================

export interface CoupleWorkspaceData {
  event: EventRecord
  categories: GuestCategory[]
  tiers: GuestTier[]
  guests: Guest[]
  wishes: EventWish[]
  albumConfig: AlbumConfig | null
  albumPhotos: AlbumPhoto[]
  mergeRequests: GuestMergeRequest[]
  retentionPolicy: MediaRetentionPolicy
}

export async function fetchCoupleEventWorkspace(
  eventId: string,
): Promise<PortalApiResult<CoupleWorkspaceData>> {
  try {
    const supabase = getSupabase()
    const [
      eventRes,
      categoriesRes,
      tiersRes,
      guestsRes,
      wishesRes,
      albumCfgRes,
      albumPhotosRes,
      mergeRes,
      retentionPolicy,
    ] = await Promise.all([
      supabase.from('events').select('*').eq('id', eventId).single(),
      supabase.from('guest_categories').select('*').eq('event_id', eventId).order('sort_order'),
      supabase.from('guest_tiers').select('*').eq('event_id', eventId).order('sort_order'),
      fetchAllPages<Raw>((from, to) =>
        supabase
          .from('guests')
          .select('*')
          .eq('event_id', eventId)
          .order('name', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to),
      ),
      supabase
        .from('event_wishes')
        .select('*')
        .eq('event_id', eventId)
        .eq('moderation_status', 'approved')
        .order('created_at', { ascending: false })
        .limit(120),
      supabase.from('album_configs').select('*').eq('event_id', eventId).maybeSingle(),
      supabase
        .from('album_photos')
        .select('*, album_participants(display_name)')
        .eq('event_id', eventId)
        .eq('moderation_status', 'approved')
        .eq('is_hidden', false)
        .order('created_at', { ascending: false })
        .limit(180),
      supabase
        .from('guest_merge_requests')
        .select('*')
        .eq('event_id', eventId)
        .order('created_at', { ascending: false })
        .limit(30),
      fetchMediaRetentionPolicy(),
    ])

    if (eventRes.error || !eventRes.data) {
      return { ok: false, message: 'Gagal memuat data acara Anda.' }
    }

    const categories = (categoriesRes.data ?? []).map((r) => mapCategory(r as Raw))
    const tiers = (tiersRes.data ?? []).map((r) => mapTier(r as Raw))
    const categoryById = new Map(categories.map((c) => [c.id, c]))
    const tierById = new Map(tiers.map((t) => [t.id, t]))

    const guests = buildGuests(
      guestsRes,
      [],
      new Map(),
      categoryById,
      tierById,
    )

    return {
      ok: true,
      data: {
        event: mapEvent(eventRes.data as Raw),
        categories,
        tiers,
        guests,
        wishes: (wishesRes.data ?? []).map((w) => mapWishRow(w as Raw)),
        albumConfig: albumCfgRes.data ? mapCoupleAlbumConfig(albumCfgRes.data as Raw) : null,
        albumPhotos: (albumPhotosRes.data ?? []).map((p) => mapCoupleAlbumPhoto(p as Raw)),
        mergeRequests: (mergeRes.data ?? []).map((m) => mapMergeRequest(m as Raw)),
        retentionPolicy,
      },
    }
  } catch {
    return { ok: false, message: 'Koneksi terganggu saat memuat Portal Pengantin.' }
  }
}

export async function submitGuestMergeRequest(params: {
  eventId: string
  note?: string
  rows: GuestMergeRequestRowPayload[]
}): Promise<PortalApiResult<GuestMergeRequest>> {
  const cleanRows: GuestMergeRequestRowPayload[] = []
  for (const r of params.rows) {
    const cleanName = r.name.replace(/\s+/g, ' ').trim()
    if (r.action === 'delete' ? !r.targetGuestId : !cleanName) continue
    const phoneRes = normalizePhoneTo628(r.phoneWa)
    if (!phoneRes.ok) {
      return { ok: false, message: `${cleanName || 'Tamu'}: ${phoneRes.message}` }
    }
    cleanRows.push({
      ...r,
      name: cleanName,
      title: r.title.replace(/\s+/g, ' ').trim(),
      pax: clampGuestHeadcount(r.pax),
      category: r.category.replace(/\s+/g, ' ').trim(),
      tier: r.tier.replace(/\s+/g, ' ').trim(),
      phoneWa: phoneRes.value ?? '',
      sessionScope: normalizeGuestSessionScope(r.sessionScope),
    })
  }

  if (cleanRows.length === 0) {
    return { ok: false, message: 'Belum ada perubahan tamu yang siap diajukan.' }
  }

  try {
    const { data, error } = await getSupabase()
      .from('guest_merge_requests')
      .insert({
        event_id: params.eventId,
        note: params.note?.trim() ? params.note.trim().slice(0, 300) : null,
        rows: cleanRows,
      })
      .select('*')
      .single()

    if (error || !data) {
      return { ok: false, message: error?.message || 'Gagal mengirim pengajuan ke WO.' }
    }
    return { ok: true, data: mapMergeRequest(data as Raw) }
  } catch {
    return { ok: false, message: 'Koneksi terganggu. Coba kirim ulang pengajuan Anda.' }
  }
}

export async function updateCoupleEventPhotos(params: {
  eventId: string
  backdropUrls?: string[]
  slideshowSeconds?: number
  albumCoverPath?: string | null
  clearCover?: boolean
}): Promise<PortalApiResult<{ welcomeBackdropUrls: string[]; welcomeSlideshowSeconds: number }>> {
  try {
    const { data, error } = await getSupabase().rpc('update_couple_event_photos', {
      p_event_id: params.eventId,
      p_backdrop_urls: params.backdropUrls ?? null,
      p_slideshow_seconds: params.slideshowSeconds ?? null,
      p_album_cover_path: params.albumCoverPath ?? null,
      p_clear_cover: Boolean(params.clearCover),
    })

    if (error) {
      return { ok: false, message: error.message || 'Gagal menyimpan foto mempelai.' }
    }
    const root = (data ?? {}) as Raw
    if (!root.ok) {
      return { ok: false, message: 'Anda tidak memiliki izin mengubah foto acara ini.' }
    }
    const urls = Array.isArray(root.welcome_backdrop_urls)
      ? root.welcome_backdrop_urls.filter((u): u is string => typeof u === 'string')
      : params.backdropUrls ?? []
    const sec = num(root.welcome_slideshow_seconds, params.slideshowSeconds ?? 8)
    return {
      ok: true,
      data: {
        welcomeBackdropUrls: urls,
        welcomeSlideshowSeconds: sec,
      },
    }
  } catch {
    return { ok: false, message: 'Koneksi terganggu saat menyimpan foto.' }
  }
}

export async function fetchEventInvitationEntitlements(
  eventId: string,
): Promise<PortalApiResult<InvitationEntitlements>> {
  try {
    const { data, error } = await getSupabase().rpc('get_event_invitation_entitlements', {
      p_event_id: eventId,
    })
    if (error || !data || typeof data !== 'object') {
      return { ok: true, data: DEFAULT_INVITATION_ENTITLEMENTS }
    }
    const root = data as Raw
    if (!root.ok || !root.entitlements || typeof root.entitlements !== 'object') {
      return { ok: true, data: DEFAULT_INVITATION_ENTITLEMENTS }
    }
    const ent = root.entitlements as Raw
    const rawTemplates = Array.isArray(ent.allowed_invitation_templates)
      ? ent.allowed_invitation_templates.filter(isValidTemplateId)
      : []
    const allowedTemplates: InvitationTemplateId[] =
      rawTemplates.length > 0 ? rawTemplates : [...DEFAULT_INVITATION_ENTITLEMENTS.allowedTemplates]
    const rawVideo = ent.invitation_video_mode
    const videoMode: InvitationVideoMode =
      rawVideo === 'none' || rawVideo === 'embed' || rawVideo === 'embed_and_upload'
        ? rawVideo
        : 'embed'

    return {
      ok: true,
      data: {
        allowedTemplates,
        maxInvitationPhotos: Math.max(0, Math.min(100, Math.round(num(ent.max_invitation_photos, 8)))),
        maxAlbumPhotos: Math.max(0, Math.min(5000, Math.round(num(ent.max_album_photos, 150)))),
        videoMode,
      },
    }
  } catch {
    return { ok: true, data: DEFAULT_INVITATION_ENTITLEMENTS }
  }
}

export async function saveInvitationStudio(params: {
  eventId: string
  invitationTemplate: InvitationTemplateId
  invitationConfig: InvitationConfig
}): Promise<
  PortalApiResult<{
    invitationTemplate: InvitationTemplateId
    invitationConfig: InvitationConfig
    updatedAt: string
  }>
> {
  try {
    const { data, error } = await getSupabase().rpc('couple_update_invitation_studio', {
      p_event_id: params.eventId,
      p_invitation_template: params.invitationTemplate,
      p_invitation_config: params.invitationConfig,
    })

    if (error) {
      return { ok: false, message: error.message || 'Gagal menyimpan undangan digital.' }
    }
    const root = (data ?? {}) as Raw
    if (!root.ok) {
      return {
        ok: false,
        message: str(root.message) || 'Tidak dapat menyimpan undangan. Periksa kuota atau paket acara Anda.',
      }
    }
    const tpl = isValidTemplateId(root.invitation_template)
      ? root.invitation_template
      : params.invitationTemplate
    return {
      ok: true,
      data: {
        invitationTemplate: tpl,
        invitationConfig: (root.invitation_config as InvitationConfig) ?? params.invitationConfig,
        updatedAt: str(root.updated_at, new Date().toISOString()),
      },
    }
  } catch {
    return { ok: false, message: 'Koneksi terganggu saat menyimpan undangan digital.' }
  }
}

// =============================================================================
//  RIWAYAT VERSI UNDANGAN (VERSION HISTORY — MAX 15 TERBARU PER ACARA)
// =============================================================================

export async function fetchInvitationRevisions(
  eventId: string,
): Promise<PortalApiResult<InvitationRevision[]>> {
  if (!eventId) return { ok: true, data: [] }
  try {
    const { data, error } = await getSupabase()
      .from('invitation_revisions')
      .select('id, event_id, config_snapshot, label, created_by, created_at')
      .eq('event_id', eventId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(MAX_INVITATION_REVISIONS)

    if (error) {
      return {
        ok: false,
        message: error.message || 'Gagal memuat riwayat versi undangan.',
      }
    }
    return {
      ok: true,
      data: (data ?? []).map((row) => mapInvitationRevisionRow(row as Raw)),
    }
  } catch {
    return { ok: false, message: 'Koneksi terganggu saat memuat riwayat versi.' }
  }
}

export async function createInvitationRevision(params: {
  eventId: string
  templateId: InvitationTemplateId
  config: InvitationConfig
  label?: string
  createdBy?: string | null
}): Promise<PortalApiResult<InvitationRevision>> {
  if (!params.eventId) {
    return { ok: false, message: 'Acara tidak ditemukan.' }
  }
  const cleanLabel = (params.label ?? '').trim().slice(0, 120) || DEFAULT_REVISION_LABEL
  const cleanAuthor = (params.createdBy ?? '').trim().slice(0, 120) || null
  const snapshotPayload = buildRevisionSnapshotPayload(params.templateId, params.config)

  try {
    const { data, error } = await getSupabase()
      .from('invitation_revisions')
      .insert({
        event_id: params.eventId,
        config_snapshot: snapshotPayload,
        label: cleanLabel,
        created_by: cleanAuthor,
      })
      .select('id, event_id, config_snapshot, label, created_by, created_at')
      .single()

    if (error || !data) {
      return {
        ok: false,
        message: error?.message || 'Gagal mencatat snapshot riwayat versi.',
      }
    }
    return { ok: true, data: mapInvitationRevisionRow(data as Raw) }
  } catch {
    return { ok: false, message: 'Koneksi terganggu saat menyimpan snapshot riwayat versi.' }
  }
}

// =============================================================================
//  KATALOG HARGA TEMA & PERMINTAAN PEMBELIAN TEMA (ADMIN + COUPLE)
// =============================================================================

export interface InvitationTemplateCatalogPayload {
  catalog: Record<InvitationTemplateId, InvitationTemplateCatalogEntry>
  purchaseWhatsappNumber: string
}

function mapTemplateRequestRow(raw: Raw): InvitationTemplateRequest | null {
  const rawTpl = str(raw.template_id)
  if (!isValidTemplateId(rawTpl)) return null
  const rawStatus = str(raw.status)
  const status: InvitationTemplateRequestStatus =
    rawStatus === 'approved' || rawStatus === 'rejected' ? rawStatus : 'pending'
  return {
    id: str(raw.id),
    tenantId: str(raw.tenant_id),
    eventId: str(raw.event_id),
    templateId: rawTpl,
    requestedPriceIdr: Math.max(0, Math.round(num(raw.requested_price_idr, 0))),
    requesterRole: raw.requester_role === 'couple' ? 'couple' : 'admin',
    requesterNote:
      typeof raw.requester_note === 'string' && raw.requester_note.trim()
        ? raw.requester_note.trim()
        : null,
    status,
    reviewedAt:
      typeof raw.reviewed_at === 'string' && raw.reviewed_at.trim() ? raw.reviewed_at : null,
    createdAt: str(raw.created_at),
  }
}

export async function fetchInvitationTemplateCatalog(): Promise<
  PortalApiResult<InvitationTemplateCatalogPayload>
> {
  const fallback: InvitationTemplateCatalogPayload = {
    catalog: { ...DEFAULT_TEMPLATE_CATALOG },
    purchaseWhatsappNumber: '',
  }
  try {
    const { data, error } = await getSupabase().rpc('get_invitation_template_catalog')
    if (error || !data || typeof data !== 'object') {
      return { ok: true, data: fallback }
    }
    const root = data as Raw
    const catalog: Record<InvitationTemplateId, InvitationTemplateCatalogEntry> = {
      ...DEFAULT_TEMPLATE_CATALOG,
    }
    const rawList = Array.isArray(root.templates) ? (root.templates as Raw[]) : []
    for (const item of rawList) {
      const tpl = str(item.template_id)
      if (!isValidTemplateId(tpl)) continue
      catalog[tpl] = {
        templateId: tpl,
        priceIdr: Math.max(0, Math.round(num(item.price_idr, catalog[tpl].priceIdr))),
        isDefaultIncluded:
          typeof item.is_default_included === 'boolean'
            ? item.is_default_included
            : catalog[tpl].isDefaultIncluded,
        updatedAt: typeof item.updated_at === 'string' ? item.updated_at : undefined,
      }
    }
    const wa =
      typeof root.purchase_whatsapp_number === 'string'
        ? root.purchase_whatsapp_number.trim()
        : ''
    return {
      ok: true,
      data: {
        catalog,
        purchaseWhatsappNumber: wa,
      },
    }
  } catch {
    return { ok: true, data: fallback }
  }
}

export async function fetchEventTemplateRequests(
  eventId: string,
): Promise<PortalApiResult<InvitationTemplateRequest[]>> {
  try {
    const { data, error } = await getSupabase().rpc('get_event_template_requests', {
      p_event_id: eventId,
    })
    if (error || !data || typeof data !== 'object') {
      return { ok: true, data: [] }
    }
    const root = data as Raw
    if (!root.ok) return { ok: true, data: [] }
    const rawList = Array.isArray(root.requests) ? (root.requests as Raw[]) : []
    const parsed = rawList
      .map((item) => mapTemplateRequestRow(item))
      .filter((r): r is InvitationTemplateRequest => r !== null)
    return { ok: true, data: parsed }
  } catch {
    return { ok: true, data: [] }
  }
}

export async function requestInvitationTemplatePurchase(params: {
  eventId: string
  templateId: InvitationTemplateId
  note?: string
}): Promise<
  PortalApiResult<{
    request: InvitationTemplateRequest
    alreadyPending: boolean
  }>
> {
  try {
    const { data, error } = await getSupabase().rpc('request_invitation_template_purchase', {
      p_event_id: params.eventId,
      p_template_id: params.templateId,
      p_note: params.note?.trim() || null,
    })
    if (error) {
      return {
        ok: false,
        message: error.message || 'Gagal mengirim permintaan pembelian tema.',
      }
    }
    const root = (data ?? {}) as Raw
    if (!root.ok) {
      return {
        ok: false,
        message: str(root.message) || 'Tidak dapat mengajukan pembelian tema saat ini.',
      }
    }
    const mapped =
      root.request && typeof root.request === 'object'
        ? mapTemplateRequestRow(root.request as Raw)
        : null
    if (!mapped) {
      return { ok: false, message: 'Respons permintaan pembelian tema tidak lengkap.' }
    }
    return {
      ok: true,
      data: {
        request: mapped,
        alreadyPending: Boolean(root.already_pending),
      },
    }
  } catch {
    return { ok: false, message: 'Koneksi terganggu saat mengirim permintaan pembelian tema.' }
  }
}

// =============================================================================
//  ADMIN: ANTREAN MERGE REQUEST & KELOLA AKUN PENGANTIN
// =============================================================================

export async function listGuestMergeRequests(
  eventId: string,
): Promise<PortalApiResult<GuestMergeRequest[]>> {
  try {
    const { data, error } = await getSupabase()
      .from('guest_merge_requests')
      .select('*')
      .eq('event_id', eventId)
      .order('created_at', { ascending: false })
      .limit(60)
    if (error) return { ok: false, message: error.message || 'Gagal memuat pengajuan tamu.' }
    return { ok: true, data: (data ?? []).map((r) => mapMergeRequest(r as Raw)) }
  } catch {
    return { ok: false, message: 'Gagal memuat antrean pengajuan tamu.' }
  }
}

export async function countPendingGuestMergeRequests(eventId: string): Promise<number> {
  try {
    const { count, error } = await getSupabase()
      .from('guest_merge_requests')
      .select('id', { count: 'exact', head: true })
      .eq('event_id', eventId)
      .eq('status', 'pending')
    if (error) return 0
    return Math.max(0, count ?? 0)
  } catch {
    return 0
  }
}

export async function applyGuestMergeRequest(
  requestId: string,
  resolutions: MergeResolutionItem[],
): Promise<PortalApiResult<{ inserted: number; updated: number; deleted: number; skipped: number }>> {
  try {
    const { data, error } = await getSupabase().rpc('apply_guest_merge_request', {
      p_request_id: requestId,
      p_resolutions: resolutions,
    })
    if (error) return { ok: false, message: error.message || 'Gagal menggabungkan daftar tamu.' }
    const root = (data ?? {}) as Raw
    if (!root.ok) {
      const code = str(root.error)
      if (code === 'pengajuan_sudah_diproses') {
        return { ok: false, message: 'Pengajuan ini sudah diproses sebelumnya.' }
      }
      if (code === 'forbidden') {
        return { ok: false, message: 'Hanya Admin yang dapat menggabungkan pengajuan tamu.' }
      }
      return { ok: false, message: 'Pengajuan tamu tidak ditemukan atau gagal diproses.' }
    }
    return {
      ok: true,
      data: {
        inserted: num(root.inserted, 0),
        updated: num(root.updated, 0),
        deleted: num(root.deleted, 0),
        skipped: num(root.skipped, 0),
      },
    }
  } catch {
    return { ok: false, message: 'Koneksi terganggu saat menggabungkan daftar tamu.' }
  }
}

export async function rejectGuestMergeRequest(
  requestId: string,
  reason?: string,
): Promise<PortalApiResult<{ id: string }>> {
  try {
    const { data, error } = await getSupabase().rpc('reject_guest_merge_request', {
      p_request_id: requestId,
      p_reason: reason?.trim() || null,
    })
    if (error) return { ok: false, message: error.message || 'Gagal menolak pengajuan.' }
    const root = (data ?? {}) as Raw
    if (!root.ok) {
      return { ok: false, message: 'Pengajuan tidak ditemukan atau sudah diproses.' }
    }
    return { ok: true, data: { id: str(root.id, requestId) } }
  } catch {
    return { ok: false, message: 'Koneksi terganggu saat menolak pengajuan.' }
  }
}

export async function fetchEventCoupleAccount(
  eventId: string,
): Promise<PortalApiResult<CoupleAccountSummary | null>> {
  try {
    const { data, error } = await getSupabase()
      .from('event_couple_accounts')
      .select('id, event_id, contact_email, phone, display_name, active, updated_at')
      .eq('event_id', eventId)
      .maybeSingle()
    if (error) return { ok: false, message: error.message || 'Gagal membaca akun pengantin.' }
    return { ok: true, data: data ? mapCoupleAccount(data as Raw) : null }
  } catch {
    return { ok: false, message: 'Gagal membaca konfigurasi akun pengantin.' }
  }
}

export interface ProvisionCoupleAccessResult {
  phone: string
  pin?: string
  created: boolean
  reset: boolean
  active: boolean
}

/**
 * WO Admin / Superadmin provisioning tunggal akses Portal Pengantin (Nomor HP + PIN 6 digit).
 * Tidak pernah membuat user duplikat pada panggilan ulang untuk `event_id` yang sama.
 */
export async function provisionCoupleAccess(params: {
  eventId: string
  couplePhone: string
  resetPin?: boolean
  active?: boolean
}): Promise<PortalApiResult<ProvisionCoupleAccessResult>> {
  const normalizedPhone = normalizeIndonesianPhone(params.couplePhone)
  if (!normalizedPhone) {
    return {
      ok: false,
      message: 'Masukkan nomor HP / WhatsApp Indonesia yang valid (10–15 digit, contoh: 0812-3456-7890).',
    }
  }

  try {
    const { data, error } = await invokeWithTimeout(
      getSupabase().functions.invoke('provision-couple-access', {
        body: {
          event_id: params.eventId,
          couple_phone: normalizedPhone,
          ...(params.resetPin !== undefined ? { reset_pin: params.resetPin } : {}),
          ...(params.active !== undefined ? { active: params.active } : {}),
        },
      }),
    )

    if (error) {
      const parsedErr = await parseEdgeFunctionError(error)
      if (parsedErr.isNetworkError) {
        return { ok: false, message: 'Gagal menghubungi server. Periksa sambungan internet.' }
      }
      if (parsedErr.status === 404 && !parsedErr.code) {
        return {
          ok: false,
          message: 'Fungsi server provision-couple-access belum di-deploy. Deploy Edge Function terlebih dahulu.',
        }
      }
      return { ok: false, message: parsedErr.message ?? 'Gagal mengatur akses pengantin.' }
    }

    const root = (data ?? {}) as Raw
    const phone = str(root.phone, normalizedPhone)
    return {
      ok: true,
      data: {
        phone,
        pin: typeof root.pin === 'string' && root.pin.trim() ? root.pin.trim() : undefined,
        created: Boolean(root.created),
        reset: Boolean(root.reset),
        active: root.active !== false,
      },
    }
  } catch (err) {
    const isTimeout = err instanceof Error && err.message === 'timeout'
    return {
      ok: false,
      message: isTimeout
        ? 'Server tidak merespons tepat waktu. Coba lagi.'
        : 'Gagal menghubungi server akses pengantin.',
    }
  }
}

export async function manageCoupleAccount(params: {
  action: 'upsert' | 'reset_password' | 'set_active'
  eventId: string
  identifier?: string
  password?: string
  displayName?: string
  active?: boolean
}): Promise<PortalApiResult<CoupleAccountSummary>> {
  try {
    const { data, error } = await invokeWithTimeout(
      getSupabase().functions.invoke('manage-couple-account', {
        body: {
          action: params.action,
          event_id: params.eventId,
          ...(params.identifier !== undefined ? { identifier: params.identifier } : {}),
          ...(params.password !== undefined ? { password: params.password } : {}),
          ...(params.displayName !== undefined ? { display_name: params.displayName } : {}),
          ...(params.active !== undefined ? { active: params.active } : {}),
        },
      }),
    )

    if (error) {
      const parsedErr = await parseEdgeFunctionError(error)
      if (parsedErr.isNetworkError) {
        return { ok: false, message: 'Gagal menghubungi server. Periksa sambungan internet.' }
      }
      if (parsedErr.status === 404 && !parsedErr.code) {
        return {
          ok: false,
          message: 'Fungsi server manage-couple-account belum di-deploy. Deploy Edge Function terlebih dahulu.',
        }
      }
      return { ok: false, message: parsedErr.message ?? 'Gagal memperbarui akun pengantin.' }
    }

    const root = (data ?? {}) as Raw
    const rawAcc = root.account as Raw | undefined
    if (!rawAcc) {
      return { ok: false, message: 'Respons server tidak lengkap.' }
    }
    return { ok: true, data: mapCoupleAccount(rawAcc) }
  } catch (err) {
    const isTimeout = err instanceof Error && err.message === 'timeout'
    return {
      ok: false,
      message: isTimeout
        ? 'Server tidak merespons tepat waktu. Coba lagi.'
        : 'Gagal menghubungi server akun pengantin.',
    }
  }
}
