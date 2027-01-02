import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../../workers/subdomain-router'

const PAGES_ORIGIN = 'https://neromoments.pages.dev'
const SUPABASE_ORIGIN = 'https://demo.supabase.co'
const SHELL_HTML =
  '<!doctype html><html lang="id"><head><title>NERO</title></head><body><div id="root"></div></body></html>'

function createPagesUpstreamMock() {
  const seenRequests: Request[] = []

  const fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(String(input), init)
      seenRequests.push(req)
      const url = new URL(req.url)

      // Simulasikan perilaku asli Cloudflare Pages: `/index.html` selalu dibalas 308 -> `/`
      if (url.origin === PAGES_ORIGIN && url.pathname === '/index.html') {
        return new Response(null, {
          status: 308,
          headers: { Location: '/' },
        })
      }

      if (url.origin === PAGES_ORIGIN && url.pathname === '/') {
        return new Response(req.method === 'HEAD' ? null : SHELL_HTML, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        })
      }

      if (url.origin === PAGES_ORIGIN && url.pathname.startsWith('/assets/')) {
        return new Response('console.log("ok")', {
          status: 200,
          headers: { 'content-type': 'application/javascript; charset=utf-8' },
        })
      }

      if (
        url.origin === SUPABASE_ORIGIN &&
        url.pathname === '/rest/v1/rpc/fetch_public_invitation'
      ) {
        return new Response(
          JSON.stringify({
            guest: { title: 'Bpk.', name: 'Agus Salim Santoso' },
            event: {
              name: 'Resepsi Adi & Suci',
              slug: 'resepsi-adi-suci',
              portal_slug: 'resepsi-adi-suci',
              invitation_template: 'ivory-editorial',
              invitation_config: { coupleNames: 'Adi & Suci' },
            },
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        )
      }

      return new Response('Not Found', { status: 404 })
    })

  return { fetchSpy, seenRequests }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('workers/subdomain-router — proksi rute undangan pada *.neromoments.com', () => {
  it('mengambil `${PAGES_ORIGIN}/` (bukan `/index.html`) dan membalas 200 OK tanpa redirect untuk semua pola rute undangan', async () => {
    const { seenRequests } = createPagesUpstreamMock()

    const cases = [
      {
        method: 'GET',
        url: 'https://resepsi-adi-suci.neromoments.com/agus-salim-santoso/i/5cPbeE82',
      },
      {
        method: 'GET',
        url: 'https://resepsi-adi-suci.neromoments.com/i/5cPbeE82?qr=1',
      },
      {
        method: 'GET',
        url: 'https://resepsi-adi-suci.neromoments.com/resepsi-adi-suci/agus-salim-santoso/i/5cPbeE82',
      },
      {
        method: 'HEAD',
        url: 'https://resepsi-adi-suci.neromoments.com/agus-salim-santoso/i/5cPbeE82',
      },
    ] as const

    for (const testCase of cases) {
      seenRequests.length = 0

      const res = await worker.fetch(
        new Request(testCase.url, {
          method: testCase.method,
          headers: {
            'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
          },
        }),
        {
          PAGES_ORIGIN: `${PAGES_ORIGIN}/`,
          ROOT_DOMAIN: 'neromoments.com',
        },
      )

      expect(seenRequests).toHaveLength(1)
      expect(seenRequests[0].url).toBe(`${PAGES_ORIGIN}/`)
      expect(seenRequests[0].url).not.toContain('/index.html')
      expect(seenRequests[0].headers.get('X-Forwarded-Host')).toBe(
        'resepsi-adi-suci.neromoments.com',
      )
      expect(seenRequests[0].headers.get('X-Forwarded-Proto')).toBe('https')
      expect(seenRequests[0].headers.get('X-Nero-Event-Slug')).toBe('resepsi-adi-suci')

      expect(res.status).toBe(200)
      expect(res.headers.get('location')).toBeNull()
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow')
      expect(res.headers.get('vary')).toContain('Host')
      if (testCase.method === 'GET') {
        expect(await res.text()).toContain('<div id="root"></div>')
      }
    }
  })

  it('crawler pratinjau tautan (WhatsApp) juga mengambil `${PAGES_ORIGIN}/` (bukan `/index.html`) dan membalas 200 OK', async () => {
    const { seenRequests } = createPagesUpstreamMock()

    class StubHtmlRewriter {
      on() {
        return this
      }
      transform(response: Response) {
        return new Response(response.body, {
          status: response.status,
          headers: response.headers,
        })
      }
    }
    vi.stubGlobal('HTMLRewriter', StubHtmlRewriter)

    const res = await worker.fetch(
      new Request('https://resepsi-adi-suci.neromoments.com/agus-salim-santoso/i/5cPbeE82', {
        headers: {
          'user-agent': 'WhatsApp/2.24.10.0',
        },
      }),
      {
        PAGES_ORIGIN,
        ROOT_DOMAIN: 'neromoments.com',
        SUPABASE_URL: SUPABASE_ORIGIN,
        SUPABASE_ANON_KEY: 'test-anon-key',
      },
    )

    const pagesRequests = seenRequests.filter((r) => new URL(r.url).origin === PAGES_ORIGIN)
    expect(pagesRequests).toHaveLength(1)
    expect(pagesRequests[0].url).toBe(`${PAGES_ORIGIN}/`)
    expect(pagesRequests[0].url).not.toContain('/index.html')
    expect(seenRequests.every((r) => !r.url.includes('/index.html'))).toBe(true)
    expect(res.status).toBe(200)
    expect(res.headers.get('location')).toBeNull()
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    expect(res.headers.get('vary')).toContain('User-Agent')
  })

  it('tetap meneruskan aset statis sesuai path asli dan mengarahkan www ke apex', async () => {
    const { seenRequests } = createPagesUpstreamMock()

    const assetRes = await worker.fetch(
      new Request('https://resepsi-adi-suci.neromoments.com/assets/index.js'),
      { PAGES_ORIGIN, ROOT_DOMAIN: 'neromoments.com' },
    )
    expect(seenRequests).toHaveLength(1)
    expect(seenRequests[0].url).toBe(`${PAGES_ORIGIN}/assets/index.js`)
    expect(assetRes.status).toBe(200)

    const wwwRes = await worker.fetch(
      new Request('https://www.neromoments.com/admin?tab=tamu'),
      { PAGES_ORIGIN, ROOT_DOMAIN: 'neromoments.com' },
    )
    expect(wwwRes.status).toBe(301)
    expect(wwwRes.headers.get('location')).toBe('https://neromoments.com/admin?tab=tamu')
  })
})
