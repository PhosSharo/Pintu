/**
 * Cloudflare Pages Function — HTMLRewriter hanya untuk crawler WhatsApp/OG.
 * Tamu manusia (termasuk `/i/:token?qr=1`): context.next() segera, nol latensi tambahan.
 */
import { fetchInvitationOgTags } from '../src/lib/waOgEdge'
import {
  buildOgMetaSnippet,
  isLinkPreviewCrawler,
  matchInvitationToken,
} from '../src/lib/waOgCrawler'

interface PagesContext {
  request: Request
  next: () => Promise<Response>
  env: {
    VITE_SUPABASE_URL?: string
    VITE_SUPABASE_ANON_KEY?: string
    SUPABASE_URL?: string
    SUPABASE_ANON_KEY?: string
  }
}

const REPLACED_OG_KEYS = new Set([
  'og:title',
  'og:description',
  'og:image',
  'og:image:secure_url',
  'og:image:type',
  'og:image:alt',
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

  const [originRes, og] = await Promise.all([
    context.next(),
    fetchInvitationOgTags({
      token,
      pageUrl: url.toString(),
      origin: url.origin,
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
  headers.set('cache-control', 'public, max-age=120, stale-while-revalidate=600')
  headers.set('vary', 'User-Agent')
  return new Response(transformed.body, { status: transformed.status, headers })
}
