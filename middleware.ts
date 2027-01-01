/**
 * Vercel Edge Middleware — menyuntikkan Open Graph hanya untuk crawler pratinjau tautan.
 * Peramban manusia tidak masuk matcher (filter User-Agent), jadi /i/:token?qr=1 tidak bertambah latensi.
 */
import { fetchInvitationOgTags } from './src/lib/waOgEdge'
import { injectOgTags, matchInvitationToken } from './src/lib/waOgCrawler'

const CRAWLER_UA =
  '(?i)(WhatsApp|facebookexternalhit|Facebot|TelegramBot|Twitterbot|Discordbot)'

export const config = {
  matcher: [
    { source: '/i/:token*', has: [{ type: 'header', key: 'user-agent', value: CRAWLER_UA }] },
    {
      source: '/:seg1/i/:token*',
      has: [{ type: 'header', key: 'user-agent', value: CRAWLER_UA }],
    },
    {
      source: '/:seg1/:seg2/i/:token*',
      has: [{ type: 'header', key: 'user-agent', value: CRAWLER_UA }],
    },
  ],
}

export default async function middleware(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const token = matchInvitationToken(url.pathname)
  const indexRes = await fetch(new URL('/index.html', url.origin))
  const html = await indexRes.text()
  const contentType = indexRes.headers.get('content-type') || 'text/html; charset=utf-8'

  if (!token) {
    return new Response(html, {
      status: indexRes.status,
      headers: { 'content-type': contentType, 'cache-control': 'no-store' },
    })
  }

  const og = await fetchInvitationOgTags({
    token,
    pageUrl: url.toString(),
    origin: url.origin,
  })
  const rewritten = injectOgTags(html, og)
  return new Response(rewritten, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=120, stale-while-revalidate=600',
    },
  })
}
