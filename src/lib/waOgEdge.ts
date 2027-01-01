/**
 * Pengambil metadata undangan untuk crawler (fetch native, timeout 1500ms).
 * Dipakai middleware Vercel dan Cloudflare Pages Function — tanpa bundel React.
 */
import {
  FALLBACK_OG_DESCRIPTION,
  FALLBACK_OG_TITLE,
  type InvitationOgTags,
} from './waOgCrawler'
import { resolveWaShareThumbnail, TEMPLATE_DEFAULT_PORTRAIT } from './waShareThumbnail'

const FETCH_TIMEOUT_MS = 1500

export interface OgEdgeEnv {
  VITE_SUPABASE_URL?: string
  VITE_SUPABASE_ANON_KEY?: string
}

function readEnv(env?: OgEdgeEnv | null): { url: string; anonKey: string } {
  const fromEnv = env ?? {}
  const processEnv =
    typeof process !== 'undefined' ? (process.env as Record<string, string | undefined>) : {}
  const url = String(
    fromEnv.VITE_SUPABASE_URL || processEnv.VITE_SUPABASE_URL || '',
  )
    .trim()
    .replace(/\/+$/, '')
  const anonKey = String(
    fromEnv.VITE_SUPABASE_ANON_KEY || processEnv.VITE_SUPABASE_ANON_KEY || '',
  ).trim()
  return { url, anonKey }
}

function fallbackOg(pageUrl: string, origin: string): InvitationOgTags {
  return {
    title: FALLBACK_OG_TITLE,
    description: FALLBACK_OG_DESCRIPTION,
    image: new URL(TEMPLATE_DEFAULT_PORTRAIT['ivory-editorial'], `${origin}/`).toString(),
    url: pageUrl,
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export async function fetchInvitationOgTags(params: {
  token: string
  pageUrl: string
  origin: string
  env?: OgEdgeEnv | null
}): Promise<InvitationOgTags> {
  const fallback = fallbackOg(params.pageUrl, params.origin)
  const { url, anonKey } = readEnv(params.env)
  const token = params.token.trim()
  if (!url || !anonKey || !token) return fallback

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const response = await fetch(`${url}/rest/v1/rpc/fetch_public_invitation`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ p_token: token }),
      signal: controller.signal,
    })
    if (!response.ok) return fallback
    const payload = (await response.json()) as unknown
    const root = asRecord(payload)
    if (!root) return fallback
    const event = asRecord(root.event)
    if (!event) return fallback
    const guest = asRecord(root.guest)
    const invitationConfig = asRecord(event.invitation_config) ?? {}
    const templateId =
      typeof event.invitation_template === 'string' && event.invitation_template.trim()
        ? event.invitation_template.trim()
        : 'ivory-editorial'
    const welcomeRaw = event.welcome_backdrop_urls
    const welcomeBackdropUrls = Array.isArray(welcomeRaw)
      ? welcomeRaw.filter((item): item is string => typeof item === 'string')
      : []

    const thumb = resolveWaShareThumbnail(invitationConfig, {
      origin: params.origin,
      templateId,
      welcomeBackdropUrls,
    })

    const cover = asRecord(invitationConfig.cover)
    const coupleNames =
      (typeof cover?.title === 'string' && cover.title.trim()) ||
      (typeof invitationConfig.coupleNames === 'string' && invitationConfig.coupleNames.trim()) ||
      (typeof event.name === 'string' && event.name.trim()) ||
      FALLBACK_OG_TITLE
    const title = coupleNames.startsWith('The Wedding of')
      ? coupleNames
      : `The Wedding of ${coupleNames}`

    const dateLabel =
      (typeof cover?.dateLabel === 'string' && cover.dateLabel.trim()) ||
      (typeof invitationConfig.eventDate === 'string' && invitationConfig.eventDate.trim()) ||
      ''
    const venue =
      (typeof invitationConfig.venueName === 'string' && invitationConfig.venueName.trim()) || ''
    const guestName = typeof guest?.name === 'string' ? guest.name.trim() : ''
    const personalized = guestName ? `Undangan untuk ${guestName}` : ''
    const description =
      [personalized, [dateLabel, venue].filter(Boolean).join(' · ')].filter(Boolean).join(' — ') ||
      FALLBACK_OG_DESCRIPTION

    return {
      title,
      description,
      image: thumb.absoluteUrl || fallback.image,
      url: params.pageUrl,
    }
  } catch {
    return fallback
  } finally {
    clearTimeout(timer)
  }
}
