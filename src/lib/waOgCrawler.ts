/**
 * Pencocokan crawler pratinjau tautan & injeksi meta Open Graph (tanpa dependensi).
 * Dipakai tes unit, Vercel Edge Function (`api/og.ts`), dan Cloudflare Pages Function.
 */

export const LINK_PREVIEW_CRAWLER_RE =
  /WhatsApp|facebookexternalhit|Facebot|TelegramBot|Twitterbot|Discordbot/i

export function isLinkPreviewCrawler(userAgent: string | null | undefined): boolean {
  return LINK_PREVIEW_CRAWLER_RE.test(userAgent ?? '')
}

/** Token undangan dari `/i/:token`, `/:guest/i/:token`, atau `/:couple/:guest/i/:token`. */
export function matchInvitationToken(pathname: string): string | null {
  const withoutQuery = pathname.split(/[?#]/)[0] ?? '/'
  const path =
    (withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`)
      .replace(/\/{2,}/g, '/')
      .replace(/\/+$/, '') || '/'

  if (/^\/a\/[^/]+\/layar$/i.test(path)) return null

  const match =
    path.match(/^\/i\/([^/]+)$/i) ||
    path.match(/^\/[^/]+\/i\/([^/]+)$/i) ||
    path.match(/^\/[^/]+\/[^/]+\/i\/([^/]+)$/i)
  if (!match?.[1]) return null
  try {
    const token = decodeURIComponent(match[1]).trim()
    return token || null
  } catch {
    return match[1].trim() || null
  }
}

export interface InvitationOgTags {
  title: string
  description: string
  image: string
  url?: string
  siteName?: string
}

export const FALLBACK_OG_TITLE = 'Undangan Digital'
export const FALLBACK_OG_DESCRIPTION =
  'Anda diundang menghadiri hari bahagia kami. Buka tautan untuk melihat undangan.'

const REDUNDANT_EVENT_PREFIX_RE =
  /^\s*(?:the\s+wedding\s+of|wedding\s+of|resepsi\s+pernikahan|resepsi|pernikahan|akad\s+nikah|walimatul\s+ursy)\s+/i

/** Membentuk judul pratinjau undangan yang rapi (`The Wedding of Adi & Suci`) tanpa awalan ganda. */
export function formatInvitationOgTitle(
  rawCoupleOrEventName: string | null | undefined,
  fallback = FALLBACK_OG_TITLE,
): string {
  const trimmed = (rawCoupleOrEventName ?? '').trim()
  if (!trimmed) return fallback
  if (/^the\s+wedding\s+of\b/i.test(trimmed)) {
    return `The Wedding of ${trimmed.replace(/^the\s+wedding\s+of\s*/i, '').trim()}`.trim()
  }
  const stripped = trimmed.replace(REDUNDANT_EVENT_PREFIX_RE, '').trim()
  if (!stripped) return fallback
  return `The Wedding of ${stripped}`
}

export function inferOgImageType(imageUrl: string): string | null {
  const clean = imageUrl.split(/[?#]/)[0]?.toLowerCase() ?? ''
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg'
  if (clean.endsWith('.png')) return 'image/png'
  if (clean.endsWith('.webp')) return 'image/webp'
  return null
}

export function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function sanitizeOgHttpUrl(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim()
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.includes('..')) return trimmed
  return ''
}

export function buildOgMetaSnippet(tags: InvitationOgTags): string {
  const title = escapeHtmlText(tags.title)
  const description = escapeHtmlText(tags.description)
  const cleanImage = sanitizeOgHttpUrl(tags.image)
  const image = escapeHtmlText(cleanImage)
  const siteName = escapeHtmlText(tags.siteName?.trim() || 'NERO')
  const cleanUrl = sanitizeOgHttpUrl(tags.url)
  const url = cleanUrl ? escapeHtmlText(cleanUrl) : ''
  const imageType = inferOgImageType(cleanImage)

  const lines = [
    `<meta name="robots" content="noindex, nofollow" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${siteName}" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
  ]
  if (image) {
    lines.push(`<meta property="og:image" content="${image}" />`)
  }
  if (/^https:\/\//i.test(cleanImage)) {
    lines.push(`<meta property="og:image:secure_url" content="${image}" />`)
  }
  if (imageType) {
    lines.push(`<meta property="og:image:type" content="${imageType}" />`)
  }
  if (image) {
    lines.push(`<meta property="og:image:alt" content="${title}" />`)
  }
  if (url) {
    lines.push(`<meta property="og:url" content="${url}" />`)
  }
  lines.push(
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
  )
  if (image) {
    lines.push(`<meta name="twitter:image" content="${image}" />`)
  }

  return `\n    ${lines.join('\n    ')}\n`
}

const OG_META_RE =
  /<meta\b[^>]*(?:property=["']og:(?:title|description|image|image:secure_url|image:type|image:alt|image:width|image:height|type|url|site_name)["']|name=["'](?:twitter:(?:card|title|description|image)|robots)["'])[^>]*>\s*/gi

export function injectOgTags(html: string, tags: InvitationOgTags): string {
  const safeTitle = escapeHtmlText(tags.title)
  let next = html.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${safeTitle}</title>`)
  next = next.replace(OG_META_RE, '')
  const snippet = buildOgMetaSnippet(tags)
  if (/<\/head>/i.test(next)) {
    return next.replace(/<\/head>/i, () => `${snippet}</head>`)
  }
  return `${snippet}${next}`
}
