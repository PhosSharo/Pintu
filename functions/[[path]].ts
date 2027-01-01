/**
 * Cloudflare Pages Function — HTMLRewriter hanya untuk crawler WhatsApp/OG.
 * Tamu manusia: context.next() segera, tanpa fetch metadata.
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
  env: { VITE_SUPABASE_URL?: string; VITE_SUPABASE_ANON_KEY?: string }
}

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
        const property = (el.getAttribute('property') || el.getAttribute('name') || '').toLowerCase()
        if (
          property === 'og:title' ||
          property === 'og:description' ||
          property === 'og:image' ||
          property === 'og:image:alt' ||
          property === 'og:type' ||
          property === 'og:url' ||
          property === 'twitter:card' ||
          property === 'twitter:title' ||
          property === 'twitter:description' ||
          property === 'twitter:image'
        ) {
          el.remove()
        }
      },
    })

  const transformed = rewriter.transform(originRes)
  const headers = new Headers(transformed.headers)
  headers.set('cache-control', 'public, max-age=120, stale-while-revalidate=600')
  return new Response(transformed.body, { status: transformed.status, headers })
}
