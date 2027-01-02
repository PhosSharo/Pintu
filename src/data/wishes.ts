/**
 * Lapisan API & Realtime untuk Ucapan & Doa Tamu (`event_wishes`) serta sinyal
 * siaran sub-detik untuk Layar Sapa TV dan Layar Proyektor.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { isSupabaseConfigured, getSupabase } from '../lib/supabase'
import { startManagedRealtimeChannel } from '../lib/realtimeReconnect'
import type { EventWish, ModerationStatus } from './types'

type Raw = Record<string, unknown>

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)

const mapModerationStatus = (v: unknown): ModerationStatus =>
  v === 'approved' || v === 'rejected' ? v : 'pending'

export function mapWishRow(raw: Raw): EventWish {
  return {
    id: str(raw.id),
    eventId: str(raw.event_id),
    guestId: typeof raw.guest_id === 'string' && raw.guest_id.trim() ? raw.guest_id : null,
    authorName: str(raw.author_name),
    message: str(raw.message),
    moderationStatus: mapModerationStatus(raw.moderation_status),
    createdAt: str(raw.created_at),
    moderatedAt:
      typeof raw.moderated_at === 'string' && raw.moderated_at.trim() ? raw.moderated_at : null,
    coupleReply:
      typeof raw.couple_reply === 'string' && raw.couple_reply.trim() ? raw.couple_reply.trim() : null,
    coupleRepliedAt:
      typeof raw.couple_replied_at === 'string' && raw.couple_replied_at.trim()
        ? raw.couple_replied_at
        : null,
  }
}

export type WishResult<T> = { ok: true; data: T } | { ok: false; message: string }

const WISH_ERROR_MESSAGES: Record<string, string> = {
  undangan_tidak_ditemukan: 'Tautan undangan tidak ditemukan.',
  undangan_nonaktif: 'Fitur undangan sedang tidak aktif untuk acara ini.',
  nama_tidak_valid: 'Nama pengirim wajib diisi (maksimal 80 karakter).',
  ucapan_tidak_valid: 'Ucapan wajib diisi (maksimal 280 karakter).',
  ucapan_tidak_ditemukan: 'Ucapan tidak ditemukan atau sudah dihapus.',
  status_tidak_valid: 'Status moderasi tidak valid.',
  balasan_terlalu_panjang: 'Balasan pengantin maksimal 280 karakter.',
  terlalu_cepat: 'Terlalu cepat mengirim ucapan. Tunggu beberapa saat lalu coba lagi.',
  forbidden: 'Anda tidak memiliki izin untuk tindakan ini.',
}

function mapWishError(err: unknown): string {
  if (typeof err === 'string') {
    return WISH_ERROR_MESSAGES[err] ?? err
  }
  if (err && typeof err === 'object' && 'message' in err) {
    const errObj = err as { code?: unknown; hint?: unknown; status?: unknown; message?: unknown }
    const raw = String(errObj.message ?? '').trim()
    const rawCode = String(errObj.code ?? '').trim()
    const rawHint = String(errObj.hint ?? '').trim()
    if (rawCode === 'PT429' || rawHint === 'rate_limited' || errObj.status === 429) {
      return raw || WISH_ERROR_MESSAGES.terlalu_cepat
    }
    if (WISH_ERROR_MESSAGES[raw]) return WISH_ERROR_MESSAGES[raw]
    if (/failed to fetch|network/i.test(raw)) {
      return 'Koneksi terganggu. Periksa jaringan internet Anda lalu coba lagi.'
    }
    if (raw) return raw
  }
  return 'Terjadi kesalahan saat memproses ucapan. Silakan coba lagi.'
}

// =============================================================================
//  RPC PUBLIK (UNDANGAN DIGITAL, PROYEKTOR, LAYAR SAPA)
// =============================================================================

export async function submitEventWish(params: {
  inviteToken: string
  authorName: string
  message: string
  eventSlug?: string | null
}): Promise<WishResult<EventWish>> {
  try {
    const { data, error } = await getSupabase().rpc('submit_event_wish', {
      p_invite_token: params.inviteToken.trim(),
      p_author_name: params.authorName.trim(),
      p_message: params.message.trim(),
      p_event_slug: params.eventSlug?.trim().toLowerCase() || null,
    })

    if (error) return { ok: false, message: mapWishError(error) }
    if (!data || typeof data !== 'object') {
      return { ok: false, message: 'Gagal mengirim ucapan. Silakan coba lagi.' }
    }

    const root = data as Raw
    if (!root.ok) return { ok: false, message: mapWishError(str(root.error)) }

    const rawWish = root.wish as Raw | undefined
    if (!rawWish) return { ok: false, message: 'Gagal mengirim ucapan.' }

    return { ok: true, data: mapWishRow(rawWish) }
  } catch (err) {
    return { ok: false, message: mapWishError(err) }
  }
}

export async function fetchPublicWishes(params: {
  eventId?: string | null
  albumSlug?: string | null
  inviteToken?: string | null
  limit?: number
}): Promise<WishResult<EventWish[]>> {
  try {
    const { data, error } = await getSupabase().rpc('fetch_public_wishes', {
      p_event_id: params.eventId?.trim() || null,
      p_album_slug: params.albumSlug?.trim() || null,
      p_invite_token: params.inviteToken?.trim() || null,
      p_limit: params.limit ?? 50,
    })

    if (error) return { ok: false, message: mapWishError(error) }
    if (!data || typeof data !== 'object') return { ok: true, data: [] }

    const root = data as Raw
    const rawItems = Array.isArray(root.items) ? (root.items as Raw[]) : []
    return {
      ok: true,
      data: rawItems
        .map(mapWishRow)
        .filter((w) => w.moderationStatus === 'approved'),
    }
  } catch (err) {
    return { ok: false, message: mapWishError(err) }
  }
}

// =============================================================================
//  RPC ADMIN (MODERASI 2-LANGKAH)
// =============================================================================

export async function listEventWishesForAdmin(
  eventId: string,
): Promise<WishResult<EventWish[]>> {
  try {
    const { data, error } = await getSupabase().rpc('list_event_wishes_for_admin', {
      p_event_id: eventId,
    })

    if (error) return { ok: false, message: mapWishError(error) }
    if (!data || typeof data !== 'object') return { ok: true, data: [] }

    const root = data as Raw
    if (!root.ok) return { ok: false, message: mapWishError(str(root.error)) }

    const rawItems = Array.isArray(root.items) ? (root.items as Raw[]) : []
    return { ok: true, data: rawItems.map(mapWishRow) }
  } catch (err) {
    return { ok: false, message: mapWishError(err) }
  }
}

export async function moderateEventWish(
  wishId: string,
  status: ModerationStatus,
): Promise<WishResult<EventWish>> {
  try {
    const { data, error } = await getSupabase().rpc('moderate_event_wish', {
      p_wish_id: wishId,
      p_status: status,
    })

    if (error) return { ok: false, message: mapWishError(error) }
    if (!data || typeof data !== 'object') {
      return { ok: false, message: 'Ucapan tidak ditemukan.' }
    }

    const root = data as Raw
    if (!root.ok) return { ok: false, message: mapWishError(str(root.error)) }

    const rawWish = root.wish as Raw | undefined
    if (!rawWish) return { ok: false, message: 'Ucapan tidak ditemukan.' }

    const mapped = mapWishRow(rawWish)
    void broadcastWishModeration(mapped.eventId, {
      action: status,
      wishId: mapped.id,
      wish: status === 'approved' ? mapped : undefined,
    })
    return { ok: true, data: mapped }
  } catch (err) {
    return { ok: false, message: mapWishError(err) }
  }
}

export async function deleteEventWish(
  wishId: string,
  eventId?: string,
): Promise<WishResult<{ id: string }>> {
  try {
    const { data, error } = await getSupabase().rpc('delete_event_wish', {
      p_wish_id: wishId,
    })

    if (error) return { ok: false, message: mapWishError(error) }
    if (!data || typeof data !== 'object') {
      return { ok: false, message: 'Ucapan tidak ditemukan.' }
    }

    const root = data as Raw
    if (!root.ok) return { ok: false, message: mapWishError(str(root.error)) }

    const resolvedEventId = str(root.event_id) || eventId || ''
    if (resolvedEventId) {
      void broadcastWishModeration(resolvedEventId, {
        action: 'deleted',
        wishId,
      })
    }
    return { ok: true, data: { id: str(root.id, wishId) } }
  } catch (err) {
    return { ok: false, message: mapWishError(err) }
  }
}

export async function replyToEventWish(
  wishId: string,
  reply: string,
): Promise<WishResult<EventWish>> {
  try {
    const { data, error } = await getSupabase().rpc('reply_to_event_wish', {
      p_wish_id: wishId,
      p_reply: reply.trim(),
    })

    if (error) return { ok: false, message: mapWishError(error) }
    if (!data || typeof data !== 'object') {
      return { ok: false, message: 'Gagal menyimpan balasan pengantin.' }
    }

    const root = data as Raw
    if (!root.ok) return { ok: false, message: mapWishError(str(root.error)) }

    const rawWish = root.wish as Raw | undefined
    if (!rawWish) return { ok: false, message: 'Ucapan tidak ditemukan.' }

    return { ok: true, data: mapWishRow(rawWish) }
  } catch (err) {
    return { ok: false, message: mapWishError(err) }
  }
}

export async function countPendingEventWishes(eventId: string): Promise<number> {
  try {
    const { count, error } = await getSupabase()
      .from('event_wishes')
      .select('id', { count: 'exact', head: true })
      .eq('event_id', eventId)
      .eq('moderation_status', 'pending')
    if (error) return 0
    return Math.max(0, count ?? 0)
  } catch {
    return 0
  }
}

// =============================================================================
//  SIARAN LANGSUNG SUB-DETIK (BROADCAST REALTIME)
// =============================================================================

export interface WishBroadcastPayload {
  action: ModerationStatus | 'deleted'
  wishId: string
  wish?: EventWish
}

export async function broadcastWishModeration(
  eventId: string,
  payload: WishBroadcastPayload,
): Promise<void> {
  if (!eventId) return
  try {
    const supabase = getSupabase()
    const channel = supabase.channel(`wishes-live:${eventId}`)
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
      event: 'wish_moderated',
      payload,
    })
    void supabase.removeChannel(channel)
  } catch {
    // Abaikan kegagalan broadcast sementara; Postgres Realtime & poll menjadi cadangan.
  }
}

export interface GuestCheckInBroadcastPayload {
  id: string
  guestId: string
  name: string
  tableName: string | null
  isVip: boolean
}

interface CachedSapaChannel {
  channel: ReturnType<ReturnType<typeof getSupabase>['channel']>
  ready: Promise<void>
  idleTimer: ReturnType<typeof globalThis.setTimeout> | null
}

const sapaBroadcastChannels = new Map<string, CachedSapaChannel>()
const SAPA_CHANNEL_IDLE_MS = 60_000

function getOrCreateSapaChannel(eventId: string): CachedSapaChannel {
  const existing = sapaBroadcastChannels.get(eventId)
  if (existing) {
    if (existing.idleTimer) globalThis.clearTimeout(existing.idleTimer)
    existing.idleTimer = globalThis.setTimeout(() => {
      sapaBroadcastChannels.delete(eventId)
      try {
        void getSupabase().removeChannel(existing.channel)
      } catch {
        /* abaikan */
      }
    }, SAPA_CHANNEL_IDLE_MS)
    return existing
  }

  const supabase = getSupabase()
  const channel = supabase.channel(`sapa-live:${eventId}`)
  const ready = new Promise<void>((resolve) => {
    const timeout = globalThis.setTimeout(resolve, 1000)
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        globalThis.clearTimeout(timeout)
        resolve()
      }
    })
  })
  const entry: CachedSapaChannel = { channel, ready, idleTimer: null }
  entry.idleTimer = globalThis.setTimeout(() => {
    sapaBroadcastChannels.delete(eventId)
    try {
      void supabase.removeChannel(channel)
    } catch {
      /* abaikan */
    }
  }, SAPA_CHANNEL_IDLE_MS)
  sapaBroadcastChannels.set(eventId, entry)
  return entry
}

/**
 * Mengirim sinyal siaran cepat saat check-in berhasil agar Layar Sapa TV
 * dapat menyambut tamu dalam hitungan milidetik di samping postgres_changes.
 * Memakai ulang 1 saluran per acara agar check-in beruntun tidak saling bentrok.
 */
export async function broadcastGuestCheckIn(
  eventId: string,
  payload: GuestCheckInBroadcastPayload,
): Promise<void> {
  if (!eventId) return
  try {
    const entry = getOrCreateSapaChannel(eventId)
    await entry.ready
    await entry.channel.send({
      type: 'broadcast',
      event: 'guest_checkin',
      payload,
    })
  } catch {
    // Abaikan kegagalan broadcast sementara; postgres_changes & poll selalu aktif.
    sapaBroadcastChannels.delete(eventId)
  }
}

// =============================================================================
//  HOOK LIVE APPROVED WISHES (LAYAR PROYEKTOR & LAYAR SAPA TV)
// =============================================================================

export function useLiveApprovedWishes(eventId: string | null | undefined, enabled = true) {
  const [wishes, setWishes] = useState<EventWish[]>([])
  const mountedRef = useRef(true)

  const refresh = useCallback(async () => {
    if (!eventId) return
    const res = await fetchPublicWishes({ eventId, limit: 60 })
    if (!mountedRef.current || !res.ok) return
    setWishes(res.data)
  }, [eventId])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!enabled || !eventId || !isSupabaseConfigured) {
      setWishes([])
      return
    }
    void refresh()

    const supabase = getSupabase()
    const managedDb = startManagedRealtimeChannel({
      supabase,
      createChannel: () =>
        supabase
          .channel(`public-wishes-db:${eventId}`)
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'event_wishes', filter: `event_id=eq.${eventId}` },
            (payload) => {
              if (!mountedRef.current) return
              if (payload.eventType === 'DELETE') {
                const oldRow = payload.old as Raw | undefined
                const oldId = oldRow?.id ? String(oldRow.id) : ''
                if (oldId) {
                  setWishes((prev) => prev.filter((w) => w.id !== oldId))
                }
                return
              }
              const newRow = payload.new as Raw | undefined
              if (!newRow?.id) return
              const mapped = mapWishRow(newRow)
              if (mapped.moderationStatus === 'approved') {
                setWishes((prev) => {
                  const filtered = prev.filter((w) => w.id !== mapped.id)
                  return [mapped, ...filtered].slice(0, 60)
                })
              } else {
                setWishes((prev) => prev.filter((w) => w.id !== mapped.id))
              }
            },
          ),
      onSubscribed: ({ isReconnect }) => {
        if (isReconnect && mountedRef.current) void refresh()
      },
    })

    // Siaran broadcast hanya dipakai sebagai pemicu segarkan data dari Postgres
    // agar ucapan palsu dari kanal publik tidak pernah melewati moderasi.
    const managedBroadcast = startManagedRealtimeChannel({
      supabase,
      createChannel: () =>
        supabase
          .channel(`wishes-live:${eventId}`)
          .on('broadcast', { event: 'wish_moderated' }, () => {
            if (!mountedRef.current) return
            void refresh()
          }),
      onSubscribed: ({ isReconnect }) => {
        if (isReconnect && mountedRef.current) void refresh()
      },
    })

    // Heartbeat ringan 30 detik sebagai jaring pengaman bila WebSocket TV sempat terputus.
    const fallbackPollTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      if (mountedRef.current) void refresh()
    }, 30_000)

    return () => {
      window.clearInterval(fallbackPollTimer)
      managedDb.dispose()
      managedBroadcast.dispose()
    }
  }, [enabled, eventId, refresh])

  return { wishes, refresh }
}
