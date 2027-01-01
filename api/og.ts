/**
 * Vercel Edge Function (`/api/og`) — injeksi Open Graph khusus crawler pratinjau tautan.
 *
 * Dipicu HANYA oleh aturan `has: user-agent` di `vercel.json` pada rute undangan
 * (`/i/:token`, `/:guest/i/:token`, `/:couple/:guest/i/:token`).
 * Peramban tamu manusia (termasuk `/i/:token?qr=1`) melewati aturan ini sepenuhnya
 * dan langsung menerima `/index.html` statis dari CDN dengan nol latensi tambahan.
 */
import { fetchInvitationOgTags } from '../src/lib/waOgEdge'
import { injectOgTags, matchInvitationToken } from '../src/lib/waOgCrawler'
import { extractEventSlugFromHost } from '../src/lib/domainRouter'

export const config = {
  runtime: 'edge',
}

const INDEX_FETCH_TIMEOUT_MS = 1200

const MINIMAL_HTML_SHELL =
  '<!doctype html><html lang="id"><head><meta charset="UTF-8" /><title>Undangan Digital</title></head><body></body></html>'

async function fetchIndexShell(origin: string): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), INDEX_FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(new URL('/index.html', `${origin}/`), {
      headers: { accept: 'text/html' },
      signal: controller.signal,
    })
    if (!res.ok) return MINIMAL_HTML_SHELL
    const text = await res.text()
    return text.includes('<head') ? text : MINIMAL_HTML_SHELL
  } catch {
    return MINIMAL_HTML_SHELL
  } finally {
    clearTimeout(timer)
  }
}

export default async function handler(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const rawPath = (url.searchParams.get('path') || '').trim()
  const safePath = rawPath.startsWith('/') && !rawPath.startsWith('//') ? rawPath : ''
  const token =
    (url.searchParams.get('token') || '').trim() ||
    (safePath ? matchInvitationToken(safePath) : null) ||
    ''

  const pageUrl = safePath ? new URL(safePath, `${url.origin}/`).toString() : url.toString()
  const expectedEventSlug = extractEventSlugFromHost(url.hostname)

  const [html, og] = await Promise.all([
    fetchIndexShell(url.origin),
    fetchInvitationOgTags({
      token,
      pageUrl,
      origin: url.origin,
      expectedEventSlug,
    }),
  ])

  const rewritten = injectOgTags(html, og)
  return new Response(rewritten, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=120, stale-while-revalidate=600',
      'strict-transport-security': 'max-age=31536000; includeSubDomains',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'permissions-policy': 'camera=(self), microphone=(), geolocation=()',
      'x-robots-tag': 'noindex, nofollow',
      vary: 'User-Agent, Host',
    },
  })
}
