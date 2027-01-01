/**
 * Pengambil metadata undangan untuk crawler (fetch native, timeout 1500ms).
 * Dipakai Vercel Edge Function (`api/og.ts`) dan Cloudflare Pages Function — tanpa bundel React.
 */
import {
  FALLBACK_OG_DESCRIPTION,
  FALLBACK_OG_TITLE,
  formatInvitationOgTitle,
  type InvitationOgTags,
} from './waOgCrawler'
import { resolveWaShareThumbnail, TEMPLATE_DEFAULT_PORTRAIT } from './waShareThumbnail'
import { matchesExpectedEventSlug, normalizeDomainSlug } from './domainRouter'

const FETCH_TIMEOUT_MS = 1500

export interface OgEdgeEnv {
  VITE_SUPABASE_URL?: string
  VITE_SUPABASE_ANON_KEY?: string
  SUPABASE_URL?: string
  SUPABASE_ANON_KEY?: string
}

function readEnv(env?: OgEdgeEnv | null): { url: string; anonKey: string } {
  const fromEnv = env ?? {}
  const processEnv =
    typeof process !== 'undefined' ? (process.env as Record<string, string | undefined>) : {}
  const url = String(
    fromEnv.VITE_SUPABASE_URL ||
      fromEnv.SUPABASE_URL ||
      processEnv.VITE_SUPABASE_URL ||
      processEnv.SUPABASE_URL ||
      '',
  )
    .trim()
    .replace(/\/+$/, '')
  const anonKey = String(
    fromEnv.VITE_SUPABASE_ANON_KEY ||
      fromEnv.SUPABASE_ANON_KEY ||
      processEnv.VITE_SUPABASE_ANON_KEY ||
      processEnv.SUPABASE_ANON_KEY ||
      '',
  ).trim()
  return { url, anonKey }
}

function fallbackOg(pageUrl: string, origin: string): InvitationOgTags {
  return {
    title: FALLBACK_OG_TITLE,
    description: FALLBACK_OG_DESCRIPTION,
    image: new URL(TEMPLATE_DEFAULT_PORTRAIT['ivory-editorial'], `${origin}/`).toString(),
    url: pageUrl,
    siteName: 'NERO',
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function formatEventDateId(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? `${trimmed}T00:00:00` : trimmed
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return trimmed
  try {
    return parsed.toLocaleDateString('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
  } catch {
    return trimmed
  }
}

function extractPathEventSlug(pageUrl: string): string | null {
  try {
    const pathname = new URL(pageUrl).pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/'
    const threeSeg = pathname.match(/^\/([^/]+)\/[^/]+\/i\/[^/]+$/i)
    if (!threeSeg?.[1]) return null
    return normalizeDomainSlug(decodeURIComponent(threeSeg[1])) || null
  } catch {
    return null
  }
}

export async function fetchInvitationOgTags(params: {
  token: string
  pageUrl: string
  origin: string
  expectedEventSlug?: string | null
  env?: OgEdgeEnv | null
}): Promise<InvitationOgTags> {
  const fallback = fallbackOg(params.pageUrl, params.origin)
  const { url, anonKey } = readEnv(params.env)
  const token = params.token.trim()
  const effectiveEventSlug =
    normalizeDomainSlug(params.expectedEventSlug) || extractPathEventSlug(params.pageUrl)
  if (!url || !anonKey || !token || !effectiveEventSlug) return fallback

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
      body: JSON.stringify({
        p_token: token,
        p_event_slug: effectiveEventSlug,
      }),
      signal: controller.signal,
    })
    if (!response.ok) return fallback
    const payload = (await response.json()) as unknown
    const root = asRecord(payload)
    if (!root) return fallback
    const event = asRecord(root.event)
    if (!event) return fallback
    const invitationConfig = asRecord(event.invitation_config) ?? {}

    // Isolasi lintas-acara pada Edge OG: jangan pernah membocorkan pratinjau acara lain.
    const slugMatches = matchesExpectedEventSlug(
      {
        slug: typeof event.slug === 'string' ? event.slug : null,
        portalSlug: typeof event.portal_slug === 'string' ? event.portal_slug : null,
        albumSlug:
          typeof event.album_slug === 'string'
            ? event.album_slug
            : typeof root.album_slug === 'string'
              ? root.album_slug
              : null,
        name: typeof event.name === 'string' ? event.name : null,
        invitationConfig: {
          coupleNames:
            typeof invitationConfig.coupleNames === 'string'
              ? invitationConfig.coupleNames
              : null,
        },
      },
      effectiveEventSlug,
    )
    if (!slugMatches) return fallback

    const guest = asRecord(root.guest)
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
    const schedules = asRecord(invitationConfig.schedules)
    const resepsi = asRecord(schedules?.resepsi)
    const akad = asRecord(schedules?.akad)

    const rawCouple =
      (typeof cover?.title === 'string' && cover.title.trim()) ||
      (typeof invitationConfig.coupleNames === 'string' && invitationConfig.coupleNames.trim()) ||
      (typeof event.name === 'string' && event.name.trim()) ||
      ''
    const title = formatInvitationOgTitle(rawCouple, FALLBACK_OG_TITLE)

    const dateLabel =
      (typeof cover?.dateLabel === 'string' && cover.dateLabel.trim()) ||
      (typeof invitationConfig.eventDate === 'string' && invitationConfig.eventDate.trim()) ||
      formatEventDateId(event.date)
    const venue =
      (typeof invitationConfig.venueName === 'string' && invitationConfig.venueName.trim()) ||
      (typeof resepsi?.venueName === 'string' && resepsi.venueName.trim()) ||
      (typeof akad?.venueName === 'string' && akad.venueName.trim()) ||
      ''

    const guestTitle = typeof guest?.title === 'string' ? guest.title.trim() : ''
    const guestName = typeof guest?.name === 'string' ? guest.name.trim() : ''
    const guestDisplay = [guestTitle, guestName].filter(Boolean).join(' ').trim()
    const personalized = guestDisplay ? `Undangan untuk ${guestDisplay}` : ''
    const description =
      [personalized, [dateLabel, venue].filter(Boolean).join(' · ')].filter(Boolean).join(' — ') ||
      FALLBACK_OG_DESCRIPTION

    return {
      title,
      description,
      image: thumb.absoluteUrl || fallback.image,
      url: params.pageUrl,
      siteName: 'NERO',
    }
  } catch {
    return fallback
  } finally {
    clearTimeout(timer)
  }
}
