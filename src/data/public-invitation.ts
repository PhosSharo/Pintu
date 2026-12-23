import { getSupabase } from '../lib/supabase'
import type { InvitationConfig, RsvpStatus } from './types'
import { mapInvitationConfig } from './queries'

export interface PublicInvitationGuest {
  id: string
  title: string | null
  name: string
  peopleInvited: number
  inviteToken: string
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
    invitationConfig: InvitationConfig
    albumSlug: string | null
  }
}

export type PublicInvitationResult =
  | { ok: true; data: PublicInvitationData }
  | { ok: false; reason: 'unavailable' | 'network' }

type RpcGuest = {
  id: string
  title: string | null
  name: string
  people_invited: number
  invite_token: string
  rsvp_status: string
  rsvp_pax: number | null
  rsvp_note: string | null
  rsvp_at: string | null
  table_name: string | null
}

const mapRsvp = (v: unknown): RsvpStatus =>
  v === 'attending' || v === 'declined' ? v : 'pending'

export async function fetchPublicInvitation(token: string): Promise<PublicInvitationResult> {
  const cleanToken = token.trim()
  if (!cleanToken) return { ok: false, reason: 'unavailable' }

  try {
    const { data, error } = await getSupabase().rpc('fetch_public_invitation', { p_token: cleanToken })
    if (error) return { ok: false, reason: 'network' }
    if (!data || typeof data !== 'object') return { ok: false, reason: 'unavailable' }

    const root = data as { guest?: RpcGuest; event?: Record<string, unknown>; album_slug?: unknown }
    if (!root.guest || !root.event) return { ok: false, reason: 'unavailable' }

    const g = root.guest
    const rawAlbumSlug = root.event.album_slug ?? root.album_slug
    const albumSlug =
      typeof rawAlbumSlug === 'string' && rawAlbumSlug.trim() ? rawAlbumSlug.trim() : null

    return {
      ok: true,
      data: {
        guest: {
          id: String(g.id),
          title: g.title ?? null,
          name: String(g.name ?? ''),
          peopleInvited: Math.max(1, Number(g.people_invited ?? 1) || 1),
          inviteToken: String(g.invite_token ?? cleanToken),
          rsvpStatus: mapRsvp(g.rsvp_status),
          rsvpPax: g.rsvp_pax == null ? null : Math.max(1, Number(g.rsvp_pax) || 1),
          rsvpNote: typeof g.rsvp_note === 'string' && g.rsvp_note.trim() ? g.rsvp_note.trim() : null,
          rsvpAt: (g.rsvp_at as string | null) ?? null,
          tableName: typeof g.table_name === 'string' && g.table_name.trim() ? g.table_name.trim() : null,
        },
        event: {
          id: String(root.event.id ?? ''),
          name: String(root.event.name ?? ''),
          date: (root.event.date as string | null) ?? null,
          invitationConfig: mapInvitationConfig(root.event.invitation_config),
          albumSlug,
        },
      },
    }
  } catch {
    return { ok: false, reason: 'network' }
  }
}

export async function submitPublicRsvp(
  token: string,
  input: { status: 'attending' | 'declined'; pax?: number; note?: string },
): Promise<
  | { ok: true; rsvpStatus: RsvpStatus; rsvpPax: number | null; rsvpNote: string | null; rsvpAt: string }
  | { ok: false; code: string }
> {
  try {
    const { data, error } = await getSupabase().rpc('submit_public_rsvp', {
      p_token: token.trim(),
      p_status: input.status,
      p_pax: input.status === 'attending' ? Math.max(1, input.pax ?? 1) : null,
      p_note: input.note?.trim() || null,
    })
    if (error || !data || typeof data !== 'object') return { ok: false, code: 'network' }
    const row = data as Record<string, unknown>
    if (!row.ok) return { ok: false, code: String(row.error ?? 'gagal') }
    return {
      ok: true,
      rsvpStatus: mapRsvp(row.rsvp_status),
      rsvpPax: row.rsvp_pax == null ? null : Math.max(1, Number(row.rsvp_pax) || 1),
      rsvpNote: typeof row.rsvp_note === 'string' && row.rsvp_note.trim() ? row.rsvp_note.trim() : null,
      rsvpAt: String(row.rsvp_at ?? new Date().toISOString()),
    }
  } catch {
    return { ok: false, code: 'network' }
  }
}