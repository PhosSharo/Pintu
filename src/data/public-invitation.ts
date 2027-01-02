/**
 * Lapisan data publik ultra-ringan khusus Undangan Digital tamu (ZERO `@supabase/supabase-js`):
 * - Menggunakan `callPublicRpc` (`fetch()` native) agar tamu HP tidak mengunduh klien
 *   Auth/Realtime/Storage penuh.
 * - Menyediakan `prefetchPublicInvitation(token)` agar `main.tsx` dapat memulai
 *   permintaan data secara paralel dengan pengunduhan chunk React sebelum render pertama.
 * - Termasuk `fetchPublicWishesLite` & `submitPublicWishLite` agar halaman undangan
 *   tetap bebas dari impor `wishes.ts` / `@supabase/supabase-js`.
 */
import { callPublicRpc } from '../lib/publicRpc'
import { matchesExpectedEventSlug, normalizeDomainSlug } from '../lib/domainRouter'
import {
  resolveEventEntitlements,
  resolveEventPackagePreset,
  type EventEntitlements,
  type PackagePreset,
} from '../lib/entitlements'
import type { EventWish, InvitationConfig, InvitationVideoMode, ModerationStatus, RsvpStatus } from './types'
import { normalizeGuestSessionScope, type GuestSessionScope } from '../lib/guestSession'
import {
  mapInvitationConfig,
  mapInvitationVideoMode,
  mapWelcomeBackdropUrls,
} from './invitationMappers'

export type PublicGuestSessionScope = GuestSessionScope

export interface PublicInvitationGuest {
  id: string
  title: string | null
  name: string
  peopleInvited: number
  inviteToken: string
  sessionScope?: PublicGuestSessionScope
  rsvpStatus: RsvpStatus
  rsvpPax: number | null
  rsvpNote: string | null
  rsvpAt: string | null
  tableName: string | null
}

export interface PublicInvitationData {
  guest: PublicInvitationGuest
  event: {
    id: string
    name: string
    date: string | null
    slug: string | null
    portalSlug: string | null
    packagePreset: PackagePreset
    entitlements: EventEntitlements
    invitationTemplate: string
    invitationConfig: InvitationConfig
    invitationVideoMode: InvitationVideoMode
    maxInvitationPhotos: number
    welcomeBackdropUrls: string[]
    albumSlug: string | null
  }
}

export type PublicInvitationResult =
  | { ok: true; data: PublicInvitationData }
  | { ok: false; reason: 'unavailable' | 'network' | 'event_mismatch' | 'module_disabled' }

type RpcGuest = {
  id: string
  title: string | null
  name: string
  people_invited: number
  invite_token: string
  session_scope?: string | null
  rsvp_status: string
  rsvp_pax: number | null
  rsvp_note: string | null
  rsvp_at: string | null
  table_name: string | null
}

const mapRsvp = (v: unknown): RsvpStatus =>
  v === 'attending' || v === 'declined' ? v : 'pending'

const mapSessionScope = (v: unknown): PublicGuestSessionScope => normalizeGuestSessionScope(v)

const PREFETCH_TTL_MS = 30_000
const prefetchedInvitations = new Map<
  string,
  {
    promise: Promise<PublicInvitationResult>
    resolved?: PublicInvitationResult
    createdAt: number
  }
>()

function makePrefetchKey(cleanToken: string, eventSlug?: string | null): string {
  const slug = normalizeDomainSlug(eventSlug)
  return `${slug || '*'}::${cleanToken}`
}

async function fetchPublicInvitationUncached(
  cleanToken: string,
  expectedEventSlug?: string | null,
): Promise<PublicInvitationResult> {
  const normalizedExpectedSlug = normalizeDomainSlug(expectedEventSlug) || null
  const rpc = await callPublicRpc<{
    error?: string
    guest?: RpcGuest
    event?: Record<string, unknown>
    album_slug?: unknown
  } | null>('fetch_public_invitation', {
    p_token: cleanToken,
    p_event_slug: normalizedExpectedSlug ?? '',
  })

  if (!rpc.ok) return { ok: false, reason: 'network' }
  const data = rpc.data
  if (!data || typeof data !== 'object') {
    return { ok: false, reason: 'unavailable' }
  }

  if (data.error === 'module_disabled') {
    return { ok: false, reason: 'module_disabled' }
  }

  if (!data.guest || !data.event) return { ok: false, reason: 'unavailable' }

  const entitlements = resolveEventEntitlements({
    package_preset: data.event.package_preset,
    entitlements: data.event.entitlements,
  })
  const packagePreset = resolveEventPackagePreset({
    package_preset: data.event.package_preset,
    entitlements,
  })
  if (!entitlements.invitation) {
    return { ok: false, reason: 'module_disabled' }
  }

  const g = data.guest
  const rawAlbumSlug = data.event.album_slug ?? data.album_slug
  const albumSlug =
    typeof rawAlbumSlug === 'string' && rawAlbumSlug.trim() ? rawAlbumSlug.trim() : null
  const eventSlug =
    typeof data.event.slug === 'string' && data.event.slug.trim()
      ? normalizeDomainSlug(data.event.slug) || null
      : null
  const eventPortalSlug =
    typeof data.event.portal_slug === 'string' && data.event.portal_slug.trim()
      ? normalizeDomainSlug(data.event.portal_slug) || null
      : null
  const mappedConfig = mapInvitationConfig(data.event.invitation_config)

  // Penjaga isolasi lintas-acara ketat: tolak token milik acara lain di subdomain ini.
  if (
    normalizedExpectedSlug &&
    !matchesExpectedEventSlug(
      {
        slug: eventSlug,
        portalSlug: eventPortalSlug,
        albumSlug,
        name: String(data.event.name ?? ''),
        invitationConfig: mappedConfig,
      },
      normalizedExpectedSlug,
    )
  ) {
    return { ok: false, reason: 'event_mismatch' }
  }

  return {
    ok: true,
    data: {
      guest: {
        id: String(g.id),
        title: g.title ?? null,
        name: String(g.name ?? ''),
        peopleInvited: Math.max(1, Number(g.people_invited ?? 1) || 1),
        inviteToken: String(g.invite_token ?? cleanToken),
        sessionScope: mapSessionScope(g.session_scope),
        rsvpStatus: mapRsvp(g.rsvp_status),
        rsvpPax: g.rsvp_pax == null ? null : Math.max(1, Number(g.rsvp_pax) || 1),
        rsvpNote:
          typeof g.rsvp_note === 'string' && g.rsvp_note.trim() ? g.rsvp_note.trim() : null,
        rsvpAt: (g.rsvp_at as string | null) ?? null,
        tableName:
          typeof g.table_name === 'string' && g.table_name.trim() ? g.table_name.trim() : null,
      },
      event: {
        id: String(data.event.id ?? ''),
        name: String(data.event.name ?? ''),
        date: (data.event.date as string | null) ?? null,
        slug: eventSlug,
        portalSlug: eventPortalSlug,
        packagePreset,
        entitlements,
        invitationTemplate:
          typeof data.event.invitation_template === 'string' &&
          data.event.invitation_template.trim()
            ? data.event.invitation_template.trim()
            : 'ivory-editorial',
        invitationConfig: mappedConfig,
        invitationVideoMode: mapInvitationVideoMode(data.event.invitation_video_mode) ?? 'embed_and_upload',
        maxInvitationPhotos: Math.max(
          0,
          Number.isFinite(Number(data.event.max_invitation_photos))
            ? Math.round(Number(data.event.max_invitation_photos))
            : 75,
        ),
        welcomeBackdropUrls: mapWelcomeBackdropUrls(data.event.welcome_backdrop_urls),
        albumSlug: entitlements.album ? albumSlug : null,
      },
    },
  }
}

/**
 * Memulai pra-muat RPC undangan seketika di `main.tsx` sebelum komponen React
 * terpasang, sekaligus mencegah permintaan ganda saat `PublicInvitation` mount.
 */
export function prefetchPublicInvitation(
  token: string,
  opts?: { eventSlug?: string | null },
): Promise<PublicInvitationResult> {
  const cleanToken = token.trim()
  if (!cleanToken) return Promise.resolve({ ok: false, reason: 'unavailable' })

  const cacheKey = makePrefetchKey(cleanToken, opts?.eventSlug)
  const now = Date.now()
  const cached = prefetchedInvitations.get(cacheKey)
  if (cached && now - cached.createdAt < PREFETCH_TTL_MS) {
    return cached.promise
  }

  const entry: {
    promise: Promise<PublicInvitationResult>
    resolved?: PublicInvitationResult
    createdAt: number
  } = {
    promise: Promise.resolve({ ok: false, reason: 'unavailable' }),
    createdAt: now,
  }

  const promise = fetchPublicInvitationUncached(cleanToken, opts?.eventSlug).then((res) => {
    // Jangan cache kegagalan jaringan agar tombol "Coba Lagi" selalu segar
    if (!res.ok && res.reason === 'network') {
      if (prefetchedInvitations.get(cacheKey) === entry) {
        prefetchedInvitations.delete(cacheKey)
      }
    } else {
      entry.resolved = res
    }
    return res
  })

  entry.promise = promise
  prefetchedInvitations.set(cacheKey, entry)
  return promise
}

/**
 * Pembacaan sinkron hasil pra-muat bila RPC sudah selesai sebelum komponen React mount,
 * menghilangkan satu siklus layar tunggu tambahan pada ponsel tamu.
 */
export function getPrefetchedInvitation(
  token: string,
  eventSlug?: string | null,
): PublicInvitationData | null {
  const cleanToken = token.trim()
  if (!cleanToken) return null
  const cacheKey = makePrefetchKey(cleanToken, eventSlug)
  const cached = prefetchedInvitations.get(cacheKey)
  if (!cached || Date.now() - cached.createdAt >= PREFETCH_TTL_MS) return null
  return cached.resolved?.ok ? cached.resolved.data : null
}

export function clearPrefetchedInvitation(token?: string, eventSlug?: string | null): void {
  if (token) {
    const clean = token.trim()
    if (eventSlug !== undefined) {
      prefetchedInvitations.delete(makePrefetchKey(clean, eventSlug))
    } else {
      for (const key of prefetchedInvitations.keys()) {
        if (key.endsWith(`::${clean}`)) prefetchedInvitations.delete(key)
      }
    }
  } else {
    prefetchedInvitations.clear()
  }
}

export async function fetchPublicInvitation(
  token: string,
  opts?: { fresh?: boolean; eventSlug?: string | null },
): Promise<PublicInvitationResult> {
  const cleanToken = token.trim()
  if (!cleanToken) return { ok: false, reason: 'unavailable' }
  if (opts?.fresh) {
    prefetchedInvitations.delete(makePrefetchKey(cleanToken, opts?.eventSlug))
  }
  return prefetchPublicInvitation(cleanToken, { eventSlug: opts?.eventSlug })
}

export type PublicRsvpDecision = Exclude<RsvpStatus, 'pending'>

export interface SubmitPublicRsvpInput {
  token: string
  eventSlug?: string | null
  status: PublicRsvpDecision
  pax?: number | null
  note?: string | null
}

export type SubmitPublicRsvpResult =
  | {
      ok: true
      data: {
        rsvpStatus: PublicRsvpDecision
        rsvpPax: number | null
        rsvpNote: string | null
        rsvpAt: string | null
      }
    }
  | { ok: false; message: string }

const RSVP_ERROR_MESSAGES: Record<string, string> = {
  undangan_tidak_ditemukan: 'Undangan tidak ditemukan.',
  acara_tidak_aktif: 'Acara sudah tidak aktif.',
  undangan_nonaktif: 'Konfirmasi kehadiran untuk acara ini belum diaktifkan.',
  catatan_terlalu_panjang: 'Catatan kehadiran maksimal 300 karakter.',
  terlalu_cepat: 'Tunggu beberapa detik sebelum memperbarui konfirmasi kembali.',
}

export async function submitPublicRsvp(
  input: SubmitPublicRsvpInput,
): Promise<SubmitPublicRsvpResult> {
  const cleanToken = input.token.trim()
  if (!cleanToken) {
    return { ok: false, message: 'Tautan undangan tidak valid.' }
  }
  const cleanNote = (input.note ?? '').trim().slice(0, 220) || null
  const paxVal =
    input.status === 'attending'
      ? Math.max(1, Math.round(Number(input.pax ?? 1) || 1))
      : null

  const rpc = await callPublicRpc<{
    ok?: boolean
    error?: string
    rsvp_status?: string
    rsvp_pax?: number | null
    rsvp_note?: string | null
    rsvp_at?: string | null
  } | null>('submit_public_rsvp', {
    p_token: cleanToken,
    p_status: input.status,
    p_pax: paxVal,
    p_note: cleanNote,
    p_event_slug: normalizeDomainSlug(input.eventSlug) || null,
  })

  if (!rpc.ok) {
    if (rpc.status === 429) {
      return {
        ok: false,
        message:
          rpc.message ||
          'Terlalu cepat memperbarui konfirmasi kehadiran. Tunggu beberapa detik lalu coba lagi.',
      }
    }
    return {
      ok: false,
      message: 'Gagal mengirim konfirmasi. Periksa koneksi internet lalu coba lagi.',
    }
  }
  const res = rpc.data
  if (!res?.ok) {
    const key = res?.error ?? ''
    return {
      ok: false,
      message: RSVP_ERROR_MESSAGES[key] ?? 'Konfirmasi tidak dapat diproses saat ini.',
    }
  }
  const status: PublicRsvpDecision = res.rsvp_status === 'declined' ? 'declined' : 'attending'
  return {
    ok: true,
    data: {
      rsvpStatus: status,
      rsvpPax:
        status === 'attending' && res.rsvp_pax != null
          ? Math.max(1, Number(res.rsvp_pax) || 1)
          : null,
      rsvpNote:
        typeof res.rsvp_note === 'string' && res.rsvp_note.trim() ? res.rsvp_note.trim() : null,
      rsvpAt: (res.rsvp_at as string | null) ?? null,
    },
  }
}

/* --------------------- Ucapan & Doa Publik (Jalur Ringan) --------------------- */

type Raw = Record<string, unknown>
const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)
const mapModStatus = (v: unknown): ModerationStatus =>
  v === 'approved' || v === 'rejected' ? v : 'pending'

function mapLiteWish(raw: Raw): EventWish {
  return {
    id: str(raw.id),
    eventId: str(raw.event_id),
    guestId: typeof raw.guest_id === 'string' && raw.guest_id.trim() ? raw.guest_id : null,
    authorName: str(raw.author_name),
    message: str(raw.message),
    moderationStatus: mapModStatus(raw.moderation_status),
    createdAt: str(raw.created_at),
    moderatedAt:
      typeof raw.moderated_at === 'string' && raw.moderated_at.trim() ? raw.moderated_at : null,
    coupleReply:
      typeof raw.couple_reply === 'string' && raw.couple_reply.trim()
        ? raw.couple_reply.trim()
        : null,
    coupleRepliedAt:
      typeof raw.couple_replied_at === 'string' && raw.couple_replied_at.trim()
        ? raw.couple_replied_at
        : null,
  }
}

const WISH_ERRORS: Record<string, string> = {
  undangan_tidak_ditemukan: 'Tautan undangan tidak ditemukan.',
  undangan_nonaktif: 'Fitur undangan sedang tidak aktif untuk acara ini.',
  nama_tidak_valid: 'Nama pengirim wajib diisi (maksimal 80 karakter).',
  ucapan_tidak_valid: 'Ucapan wajib diisi (maksimal 280 karakter).',
  terlalu_cepat: 'Terlalu cepat mengirim ucapan. Tunggu beberapa saat lalu coba lagi.',
}

export async function fetchPublicWishesLite(params: {
  eventId?: string | null
  inviteToken?: string | null
  limit?: number
}): Promise<{ ok: true; data: EventWish[] } | { ok: false; message: string }> {
  const rpc = await callPublicRpc<Raw | null>('fetch_public_wishes', {
    p_event_id: params.eventId?.trim() || null,
    p_album_slug: null,
    p_invite_token: params.inviteToken?.trim() || null,
    p_limit: params.limit ?? 60,
  })
  if (!rpc.ok) {
    if (rpc.status === 429) {
      return {
        ok: false,
        message:
          rpc.message ||
          'Terlalu cepat mengirim ucapan. Tunggu beberapa saat sebelum mengirim ucapan lagi.',
      }
    }
    return {
      ok: false,
      message: 'Koneksi terganggu. Periksa jaringan internet Anda lalu coba lagi.',
    }
  }
  const items = Array.isArray(rpc.data?.items) ? (rpc.data.items as Raw[]) : []
  return {
    ok: true,
    data: items.map(mapLiteWish).filter((w) => w.moderationStatus === 'approved'),
  }
}

export async function submitPublicWishLite(params: {
  inviteToken: string
  eventSlug?: string | null
  authorName: string
  message: string
}): Promise<{ ok: true; data: EventWish } | { ok: false; message: string }> {
  const rpc = await callPublicRpc<Raw | null>('submit_event_wish', {
    p_invite_token: params.inviteToken.trim(),
    p_author_name: params.authorName.trim(),
    p_message: params.message.trim(),
    p_event_slug: normalizeDomainSlug(params.eventSlug) || null,
  })
  if (!rpc.ok) {
    if (rpc.status === 429) {
      return {
        ok: false,
        message:
          rpc.message ||
          'Terlalu cepat mengirim ucapan. Tunggu beberapa saat sebelum mengirim ucapan lagi.',
      }
    }
    return {
      ok: false,
      message: 'Koneksi terganggu. Periksa jaringan internet Anda lalu coba lagi.',
    }
  }
  const root = rpc.data
  if (!root?.ok) {
    const code = str(root?.error)
    return {
      ok: false,
      message: WISH_ERRORS[code] ?? 'Gagal mengirim ucapan. Silakan coba lagi.',
    }
  }
  const rawWish = root.wish as Raw | undefined
  if (!rawWish) {
    return { ok: false, message: 'Gagal mengirim ucapan.' }
  }
  return { ok: true, data: mapLiteWish(rawWish) }
}
