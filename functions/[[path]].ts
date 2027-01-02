/**
 * Cloudflare Pages Function — HTMLRewriter khusus crawler WhatsApp/OG dengan
 * dukungan penuh `X-Forwarded-Host` dari Worker proxy `*.neromoments.com`.
 * Tamu manusia (termasuk `/i/:token?qr=1`): `context.next()` segera, nol latensi tambahan.
 */
import { fetchInvitationOgTags } from '../src/lib/waOgEdge'
import {
  buildOgMetaSnippet,
  isLinkPreviewCrawler,
  matchInvitationToken,
} from '../src/lib/waOgCrawler'
import { extractEventSlugFromHost, parseHostnameRole } from '../src/lib/domainRouter'

interface PagesContext {
  request: Request
  next: () => Promise<Response>
  env: {
    VITE_SUPABASE_URL?: string
    VITE_SUPABASE_ANON_KEY?: string
    SUPABASE_URL?: string
    SUPABASE_ANON_KEY?: string
    VITE_ROOT_DOMAIN?: string
    ROOT_DOMAIN?: string
  }
}

const REPLACED_OG_KEYS = new Set([
  'robots',
  'og:title',
  'og:description',
  'og:image',
  'og:image:secure_url',
  'og:image:type',
  'og:image:alt',
  'og:image:width',
  'og:image:height',
  'og:type',
  'og:url',
  'og:site_name',
  'twitter:card',
  'twitter:title',
  'twitter:description',
  'twitter:image',
])

export async function onRequest(context: PagesContext): Promise<Response> {
  const ua = context.request.headers.get('user-agent')
  if (!isLinkPreviewCrawler(ua)) {
    return context.next()
  }

  const url = new URL(context.request.url)
  const token = matchInvitationToken(url.pathname)
  if (!token) {
    return context.next()
  }

  // Validasi ketat `X-Forwarded-Host`: hanya terima domain akar / subdomain acara resmi NERO
  // untuk mencegah peracunan cache OG atau injeksi host/protokol bila `*.pages.dev` diakses langsung.
  const rootDomain = (context.env.ROOT_DOMAIN || context.env.VITE_ROOT_DOMAIN || 'neromoments.com')
    .trim()
    .toLowerCase()
  const rawForwardedHost = context.request.headers
    .get('x-forwarded-host')
    ?.split(',')[0]
    ?.trim()
    .toLowerCase()
  const forwardedRole = rawForwardedHost ? parseHostnameRole(rawForwardedHost, rootDomain) : null
  const trustedForwardedHost =
    forwardedRole && (forwardedRole.kind === 'apex' || forwardedRole.kind === 'event')
      ? forwardedRole.hostname
      : null

  const effectiveHost = trustedForwardedHost || url.host
  const canonicalOrigin = trustedForwardedHost ? `https://${trustedForwardedHost}` : url.origin
  const canonicalPageUrl = `${canonicalOrigin}${url.pathname}${url.search}`

  const expectedEventSlug = extractEventSlugFromHost(effectiveHost, rootDomain)

  const [originRes, og] = await Promise.all([
    context.next(),
    fetchInvitationOgTags({
      token,
      pageUrl: canonicalPageUrl,
      origin: canonicalOrigin,
      expectedEventSlug,
      env: context.env,
    }),
  ])

  const contentType = originRes.headers.get('content-type') || ''
  if (!contentType.toLowerCase().includes('text/html')) {
    return originRes
  }

  const rewriter = new HTMLRewriter()
    .on('title', {
      element(el) {
        el.setInnerContent(og.title)
      },
    })
    .on('head', {
      element(el) {
        el.append(buildOgMetaSnippet(og), { html: true })
      },
    })
    .on('meta', {
      element(el) {
        const key = (el.getAttribute('property') || el.getAttribute('name') || '').toLowerCase()
        if (REPLACED_OG_KEYS.has(key)) {
          el.remove()
        }
      },
    })

  const transformed = rewriter.transform(originRes)
  const headers = new Headers(transformed.headers)
  headers.set('x-robots-tag', 'noindex, nofollow')
  headers.set('x-content-type-options', 'nosniff')
  headers.set('x-frame-options', 'DENY')
  headers.set('referrer-policy', 'strict-origin-when-cross-origin')
  headers.set('cache-control', 'public, max-age=120, stale-while-revalidate=600')
  headers.set('vary', 'User-Agent, Host, X-Forwarded-Host')
  return new Response(transformed.body, { status: transformed.status, headers })
}
