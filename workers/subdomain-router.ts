/**
 * Cloudflare Worker Proxy untuk Wildcard Subdomain `*.neromoments.com/*` -> Cloudflare Pages.
 *
 * Tugas utama:
 * 1. Redirect 301 `www.neromoments.com/*` -> `https://neromoments.com/*`.
 * 2. Memproksi `neromoments.com/*` dan `{eventSlug}.neromoments.com/*` secara transparan
 *    ke origin Cloudflare Pages (`PAGES_ORIGIN`) sambil menjaga header `X-Forwarded-Host`,
 *    `X-Forwarded-Proto`, dan `X-Nero-Event-Slug`.
 * 3. Untuk crawler pratinjau tautan (WhatsApp, Facebook, Telegram, Twitter, Discord) pada
 *    rute Undangan Digital (`/i/:token`, `/:guest/i/:token`, `/:slug/:guest/i/:token`),
 *    menjalankan injeksi Open Graph langsung di Edge dengan isolasi ketat `{eventSlug}`
 *    sehingga token milik acara lain tidak pernah membocorkan pratinjau pernikahan lain.
 */
import { fetchInvitationOgTags } from '../src/lib/waOgEdge'
import {
  buildOgMetaSnippet,
  isLinkPreviewCrawler,
  matchInvitationToken,
} from '../src/lib/waOgCrawler'
import { parseHostnameRole } from '../src/lib/domainRouter'

interface WorkerEnv {
  PAGES_ORIGIN: string
  ROOT_DOMAIN?: string
  VITE_SUPABASE_URL?: string
  VITE_SUPABASE_ANON_KEY?: string
  SUPABASE_URL?: string
  SUPABASE_ANON_KEY?: string
}

interface CfHtmlRewriterElement {
  getAttribute(name: string): string | null
  setInnerContent(content: string, options?: { html?: boolean }): void
  append(content: string, options?: { html?: boolean }): void
  remove(): void
}

interface CfHtmlRewriter {
  on(selector: string, handlers: { element(el: CfHtmlRewriterElement): void }): CfHtmlRewriter
  transform(response: Response): Response
}

declare const HTMLRewriter: new () => CfHtmlRewriter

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

const NERO_CSP =
  "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' 'wasm-unsafe-eval'; script-src-attr 'none'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://*.supabase.co https://*.neromoments.com https://*.r2.dev https://i.ytimg.com https:; media-src 'self' blob: https://*.supabase.co https://*.neromoments.com https://*.r2.dev https:; connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.r2.cloudflarestorage.com https://*.r2.dev https://*.neromoments.com https://fastly.jsdelivr.net https://*.ingest.de.sentry.io https://*.ingest.sentry.io; frame-src 'self' https://www.youtube-nocookie.com https://player.vimeo.com https://maps.google.com https://www.google.com; worker-src 'self'; manifest-src 'self'; upgrade-insecure-requests"

const SECURITY_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ['Strict-Transport-Security', 'max-age=31536000; includeSubDomains'],
  ['X-Content-Type-Options', 'nosniff'],
  ['X-Frame-Options', 'DENY'],
  ['Referrer-Policy', 'strict-origin-when-cross-origin'],
  ['Permissions-Policy', 'camera=(self), microphone=(), geolocation=()'],
  ['Content-Security-Policy', NERO_CSP],
]

const PRIVATE_NOINDEX_PATH_RE =
  /^\/(?:admin|console|api|bride|a|sapa)(?:\/|$)|^\/(?:[^/]+\/)?(?:[^/]+\/)?i\/[^/]+(?:\/|$)/i

function isPrivateNoindexPath(pathname: string): boolean {
  const clean = pathname.replace(/\/{2,}/g, '/') || '/'
  return PRIVATE_NOINDEX_PATH_RE.test(clean)
}

function applySecurityHeaders(headers: Headers, options?: { noindex?: boolean }): Headers {
  for (const [key, value] of SECURITY_HEADERS) {
    headers.set(key, value)
  }
  if (options?.noindex) {
    headers.set('X-Robots-Tag', 'noindex, nofollow')
  } else {
    headers.delete('X-Robots-Tag')
  }
  return headers
}

const INVALID_SUBDOMAIN_HTML = `<!doctype html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Alamat Tidak Ditemukan — NERO</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#FAF7F4;color:#1F1D1B;font-family:system-ui,-apple-system,sans-serif;padding:24px;text-align:center}
    main{max-width:420px;background:#fff;border:1px solid #EAE2DA;border-radius:16px;padding:32px}
    h1{font-size:20px;margin:0 0 8px}
    p{font-size:14px;line-height:1.6;color:#5B544F;margin:0 0 20px}
    a{display:inline-block;padding:10px 18px;border-radius:10px;background:#4E8A6E;color:#fff;text-decoration:none;font-weight:600;font-size:14px}
  </style>
</head>
<body>
  <main>
    <h1>Alamat Acara Tidak Valid</h1>
    <p>Subdomain yang Anda buka tidak sesuai format alamat acara NERO. Periksa kembali tautan yang dibagikan penyelenggara.</p>
    <a href="https://neromoments.com">Ke Halaman Utama NERO</a>
  </main>
</body>
</html>`

function resolvePagesOrigin(env: WorkerEnv): string {
  return (env.PAGES_ORIGIN || '').trim().replace(/\/+$/, '')
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const incomingUrl = new URL(request.url)
    const rootDomain = (env.ROOT_DOMAIN || 'neromoments.com').trim().toLowerCase()
    const hostRole = parseHostnameRole(incomingUrl.hostname, rootDomain)

    // 1. Redirect permanen `www.neromoments.com` -> `https://neromoments.com`
    if (hostRole.kind === 'www') {
      const target = `https://${hostRole.rootDomain}${incomingUrl.pathname}${incomingUrl.search}`
      const redirectHeaders = new Headers({ Location: target })
      applySecurityHeaders(redirectHeaders, { noindex: false })
      return new Response(null, { status: 301, headers: redirectHeaders })
    }

    // 2. Tolak subdomain cacat (multi-level / 1 karakter / ilegal)
    if (hostRole.kind === 'invalid') {
      const invalidHeaders = new Headers({
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      })
      applySecurityHeaders(invalidHeaders, { noindex: true })
      return new Response(INVALID_SUBDOMAIN_HTML, {
        status: 404,
        headers: invalidHeaders,
      })
    }

    const pagesOrigin = resolvePagesOrigin(env)
    if (!pagesOrigin) {
      const errHeaders = new Headers({ 'content-type': 'text/plain; charset=utf-8' })
      applySecurityHeaders(errHeaders, { noindex: true })
      return new Response('Konfigurasi PAGES_ORIGIN belum diatur.', {
        status: 500,
        headers: errHeaders,
      })
    }

    const eventSlug = hostRole.kind === 'event' ? hostRole.eventSlug : null
    const shouldNoindex = hostRole.kind !== 'apex' || isPrivateNoindexPath(incomingUrl.pathname)
    const matchedInviteToken = matchInvitationToken(incomingUrl.pathname)
    const isReadMethod = request.method === 'GET' || request.method === 'HEAD'
    // Untuk rute undangan (`/i/:token`, `/:guest/i/:token`, `/:couple/:guest/i/:token`),
    // Worker ini sudah menangani routing subdomain & injeksi OG crawler sendiri — ambil
    // shell HTML statis langsung dari `/` di CDN Pages (dikecualikan di `_routes.json`) agar
    // `functions/[[path]].ts` tidak terpicu ganda maupun terkena redirect 308 `/index.html` -> `/`.
    const upstreamPath =
      matchedInviteToken && isReadMethod
        ? '/'
        : `${incomingUrl.pathname}${incomingUrl.search}`
    const upstreamUrl = new URL(upstreamPath, `${pagesOrigin}/`)

    // Teruskan permintaan ke Cloudflare Pages dengan `X-Forwarded-Host` terjaga
    const proxyHeaders = new Headers(request.headers)
    proxyHeaders.set('X-Forwarded-Host', incomingUrl.hostname)
    proxyHeaders.set('X-Forwarded-Proto', 'https')
    if (eventSlug) {
      proxyHeaders.set('X-Nero-Event-Slug', eventSlug)
    } else {
      proxyHeaders.delete('X-Nero-Event-Slug')
    }
    proxyHeaders.delete('host')

    const upstreamReq = new Request(upstreamUrl.toString(), {
      method: request.method,
      headers: proxyHeaders,
      body: isReadMethod ? undefined : request.body,
      redirect: 'manual',
    })

    const ua = request.headers.get('user-agent')
    const inviteToken = isLinkPreviewCrawler(ua) ? matchedInviteToken : null

    // Jalur cepat tamu manusia / aset statis: langsung streaming dari Cloudflare Pages
    if (!inviteToken) {
      const originRes = await fetch(upstreamReq)
      const headers = new Headers(originRes.headers)
      applySecurityHeaders(headers, { noindex: shouldNoindex })
      headers.set('Vary', mergeVary(headers.get('Vary'), 'Host'))
      return new Response(originRes.body, {
        status: originRes.status,
        statusText: originRes.statusText,
        headers,
      })
    }

    // Jalur crawler pratinjau tautan (WhatsApp / OG): ambil HTML Pages + metadata OG paralel
    const canonicalOrigin = `https://${incomingUrl.hostname}`
    const canonicalPageUrl = `${canonicalOrigin}${incomingUrl.pathname}${incomingUrl.search}`
    const [originRes, og] = await Promise.all([
      fetch(upstreamReq),
      fetchInvitationOgTags({
        token: inviteToken,
        pageUrl: canonicalPageUrl,
        origin: canonicalOrigin,
        expectedEventSlug: eventSlug,
        env,
      }),
    ])

    const contentType = originRes.headers.get('content-type') || ''
    if (!contentType.toLowerCase().includes('text/html')) {
      const passthroughHeaders = new Headers(originRes.headers)
      applySecurityHeaders(passthroughHeaders, { noindex: true })
      return new Response(originRes.body, {
        status: originRes.status,
        statusText: originRes.statusText,
        headers: passthroughHeaders,
      })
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
    applySecurityHeaders(headers, { noindex: true })
    headers.set('cache-control', 'public, max-age=120, stale-while-revalidate=600')
    headers.set('vary', mergeVary(headers.get('vary'), 'User-Agent, Host'))
    return new Response(transformed.body, {
      status: transformed.status,
      headers,
    })
  },
}

function mergeVary(existing: string | null, addition: string): string {
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of `${existing || ''},${addition}`.split(',')) {
    const clean = part.trim()
    if (!clean) continue
    const lower = clean.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    out.push(clean)
  }
  return out.join(', ')
}
