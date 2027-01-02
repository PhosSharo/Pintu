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

/**
 * Foto sampul potret JPEG bawaan tiap tema (ringan < 170 KB & paling andal
 * untuk crawler `og:image` WhatsApp dibanding WebP).
 */
export const TEMPLATE_DEFAULT_PORTRAIT: Readonly<Record<string, string>> = {
  'ivory-editorial': '/placeholder-bride-photo/potrait-2.jpg',
  'sage-botanika': '/placeholder-bride-photo/potrait-2.jpg',
  'keraton-noir-25d': '/placeholder-bride-photo/potrait-4.jpg',
  'palembang-papercut': '/placeholder-bride-photo/potrait-4.jpg',
}

function readStr(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** Hanya izinkan path lokal aman (`/…`) atau URL `http(s)://` / `//…` (tolak `javascript:`, `data:`, dll.). */
function sanitizeThumbUrl(value: unknown): string {
  const trimmed = readStr(value)
  if (!trimmed) return ''
  if (/^(javascript|data|vbscript|blob|file):/i.test(trimmed)) return ''
  if (trimmed.startsWith('//')) {
    return sanitizeThumbUrl(`https:${trimmed}`)
  }
  if (trimmed.startsWith('/')) {
    return trimmed.includes('..') ? '' : trimmed
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return ''
    return parsed.toString()
  } catch {
    return ''
  }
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
  const trimmed = sanitizeThumbUrl(url)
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
 * Crawler WhatsApp/Meta paling andal menerima JPEG/PNG dan sering gagal memuat
 * pratinjau WebP/AVIF. Tolak URL `.webp`/`.avif` untuk `og:image`.
 */
export function isWhatsappSafeOgImageUrl(url: string): boolean {
  const clean = url.split(/[?#]/)[0]?.toLowerCase() ?? ''
  if (!clean) return false
  return !clean.endsWith('.webp') && !clean.endsWith('.avif')
}

function sanitizeWaOgThumbUrl(value: unknown): string {
  const clean = sanitizeThumbUrl(value)
  if (!clean || !isWhatsappSafeOgImageUrl(clean)) return ''
  return clean
}

/**
 * 1. `waShareThumbnailUrl` kustom (JPEG/non-WebP) bila terisi & valid
 * 2. Foto sampul/hero potret pasangan (`cover.heroPhotoUrl`, non-WebP)
 * 3. Latar sambutan acara (`welcomeBackdropUrls`, non-WebP) bila tersedia
 * 4. Foto potret JPEG bawaan tema aktif (`<= 170 KB`)
 */
export function resolveWaShareThumbnail(
  config: { waShareThumbnailUrl?: unknown; cover?: unknown } | null | undefined,
  ctx: ResolveWaShareThumbnailContext = {},
): WaShareThumbnailResult {
  const origin = ctx.origin
  const custom = sanitizeWaOgThumbUrl(config?.waShareThumbnailUrl)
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
  const hero = sanitizeWaOgThumbUrl(cover?.heroPhotoUrl)
  if (hero) {
    return {
      url: hero,
      source: 'default_portrait',
      absoluteUrl: toAbsoluteHttpsUrl(hero, origin),
    }
  }

  const welcome = (ctx.welcomeBackdropUrls ?? []).map(sanitizeWaOgThumbUrl).find(Boolean)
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
