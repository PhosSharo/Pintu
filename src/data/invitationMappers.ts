/**
 * Pemeta murni untuk kolom konfigurasi undangan (`invitation_config`,
 * `invitation_video_mode`, `welcome_backdrop_urls`) tanpa dependensi Supabase,
 * sehingga dapat dipakai langsung pada jalur cepat Undangan Digital tamu.
 */
import type { InvitationConfig, InvitationVideoMode } from './types'

export const mapInvitationConfig = (raw: unknown): InvitationConfig => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const r = raw as Record<string, unknown>
  const opt = (key: keyof InvitationConfig) => {
    const v = r[key]
    return typeof v === 'string' && v.trim() ? v.trim() : undefined
  }
  const waThumbUrl = opt('waShareThumbnailUrl')
  const rawThumbBytes = r.waShareThumbnailBytes
  const waThumbBytes =
    waThumbUrl && typeof rawThumbBytes === 'number' && Number.isFinite(rawThumbBytes) && rawThumbBytes > 0
      ? Math.round(rawThumbBytes)
      : undefined
  return {
    ...r,
    coupleNames: opt('coupleNames'),
    eventDate: opt('eventDate'),
    eventTime: opt('eventTime'),
    venueName: opt('venueName'),
    venueAddress: opt('venueAddress'),
    mapsUrl: opt('mapsUrl'),
    dressCode: opt('dressCode'),
    welcomeNote: opt('welcomeNote'),
    giftBankInfo: opt('giftBankInfo'),
    waShareThumbnailUrl: waThumbUrl,
    waShareThumbnailBytes: waThumbBytes,
  }
}

export const mapInvitationVideoMode = (raw: unknown): InvitationVideoMode | null => {
  if (raw === 'none' || raw === 'embed' || raw === 'embed_and_upload') return raw
  return null
}

export const mapWelcomeBackdropUrls = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())
    .slice(0, 8)
}
