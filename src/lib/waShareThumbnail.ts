/**
 * Resolusi thumbnail pratinjau tautan WhatsApp (Open Graph `og:image`).
 * Murni, tanpa DOM — aman dipakai di Panel Admin, undangan publik, dan edge crawler.
 */
export type WaShareThumbnailSource = 'custom' | 'default_portrait'

export interface WaShareThumbnailResult {
  url: string
  source: WaShareThumbnailSource
  absoluteUrl: string
}

/** Foto sampul potret bawaan tiap tema (selaras dengan `TEMPLATE_SHOWCASE_MEDIA.*.hero`). */
export const TEMPLATE_DEFAULT_PORTRAIT: Readonly<Record<string, string>> = {
  'ivory-editorial': '/placeholder-bride-photo/potrait-2.webp',
  'sage-botanika': '/placeholder-bride-photo/potrait-2.webp',
  'keraton-noir-25d': '/placeholder-bride-photo/potrait-4.webp',
  'palembang-papercut': '/placeholder-bride-photo/potrait-4.webp',
}

function readStr(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function readOrigin(explicit?: string | null): string {
  const trimmed = (explicit ?? '').trim()
  if (trimmed) return trimmed.replace(/\/+$/, '')
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, '')
  }
  return ''
}

/** Mengubah path lokal atau URL http menjadi URL absolut HTTPS (localhost tetap http). */
export function toAbsoluteHttpsUrl(url: string, origin?: string | null): string {
  const trimmed = url.trim()
  if (!trimmed) return ''
  const base = readOrigin(origin)
  try {
    const abs = new URL(trimmed, base || 'https://invalid.local')
    if (!base && abs.hostname === 'invalid.local') return trimmed
    if (abs.protocol === 'https:') return abs.toString()
    const host = abs.hostname
    if (host === 'localhost' || host === '127.0.0.1') return abs.toString()
    abs.protocol = 'https:'
    return abs.toString()
  } catch {
    return trimmed
  }
}

export interface ResolveWaShareThumbnailContext {
  origin?: string | null
  templateId?: string | null
  welcomeBackdropUrls?: readonly string[] | null
}

/**
 * 1. `waShareThumbnailUrl` kustom bila terisi
 * 2. Foto sampul/hero potret pasangan (`cover.heroPhotoUrl`)
 * 3. Foto potret bawaan tema aktif
 */
export function resolveWaShareThumbnail(
  config: { waShareThumbnailUrl?: unknown; cover?: unknown } | null | undefined,
  ctx: ResolveWaShareThumbnailContext = {},
): WaShareThumbnailResult {
  const origin = ctx.origin
  const custom = readStr(config?.waShareThumbnailUrl)
  if (custom) {
    return {
      url: custom,
      source: 'custom',
      absoluteUrl: toAbsoluteHttpsUrl(custom, origin),
    }
  }

  const cover =
    config?.cover && typeof config.cover === 'object'
      ? (config.cover as Record<string, unknown>)
      : null
  const hero = readStr(cover?.heroPhotoUrl)
  if (hero) {
    return {
      url: hero,
      source: 'default_portrait',
      absoluteUrl: toAbsoluteHttpsUrl(hero, origin),
    }
  }

  const welcome = (ctx.welcomeBackdropUrls ?? []).map(readStr).find(Boolean)
  if (welcome) {
    return {
      url: welcome,
      source: 'default_portrait',
      absoluteUrl: toAbsoluteHttpsUrl(welcome, origin),
    }
  }

  const templateId = readStr(ctx.templateId) || 'ivory-editorial'
  const fallback =
    TEMPLATE_DEFAULT_PORTRAIT[templateId] ?? TEMPLATE_DEFAULT_PORTRAIT['ivory-editorial']
  return {
    url: fallback,
    source: 'default_portrait',
    absoluteUrl: toAbsoluteHttpsUrl(fallback, origin),
  }
}
