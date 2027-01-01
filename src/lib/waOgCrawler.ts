/**
 * Pencocokan crawler pratinjau tautan & injeksi meta Open Graph (tanpa dependensi).
 * Dipakai tes unit, middleware Vercel, dan Cloudflare Pages Function.
 */

export const LINK_PREVIEW_CRAWLER_RE =
  /WhatsApp|facebookexternalhit|Facebot|TelegramBot|Twitterbot|Discordbot/i

export function isLinkPreviewCrawler(userAgent: string | null | undefined): boolean {
  return LINK_PREVIEW_CRAWLER_RE.test(userAgent ?? '')
}

/** Token undangan dari `/i/:token`, `/:guest/i/:token`, atau `/:couple/:guest/i/:token`. */
export function matchInvitationToken(pathname: string): string | null {
  const withoutQuery = pathname.split(/[?#]/)[0] ?? '/'
  const path = (withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`)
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
}

export function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function buildOgMetaSnippet(tags: InvitationOgTags): string {
  const title = escapeHtmlText(tags.title)
  const description = escapeHtmlText(tags.description)
  const image = escapeHtmlText(tags.image)
  const url = tags.url ? escapeHtmlText(tags.url) : ''
  const urlTag = url ? `\n    <meta property="og:url" content="${url}" />` : ''
  return `
    <meta property="og:type" content="website" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:image" content="${image}" />
    <meta property="og:image:alt" content="${title}" />${urlTag}
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${title}" />
    <meta name="twitter:description" content="${description}" />
    <meta name="twitter:image" content="${image}" />
`
}

const OG_META_RE =
  /<meta\b[^>]*(?:property=["']og:(?:title|description|image|image:alt|type|url)["']|name=["']twitter:(?:card|title|description|image)["'])[^>]*>\s*/gi

export function injectOgTags(html: string, tags: InvitationOgTags): string {
  const safeTitle = escapeHtmlText(tags.title)
  let next = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`)
  next = next.replace(OG_META_RE, '')
  const snippet = buildOgMetaSnippet(tags)
  if (/<\/head>/i.test(next)) {
    return next.replace(/<\/head>/i, `${snippet}</head>`)
  }
  return `${snippet}${next}`
}

export const FALLBACK_OG_TITLE = 'Undangan Digital'
export const FALLBACK_OG_DESCRIPTION =
  'Anda diundang menghadiri hari bahagia kami. Buka tautan untuk melihat undangan.'
