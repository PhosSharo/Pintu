import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  downloadUrlViaBlobOrShare,
  isMobileOrInAppBrowser,
  saveBlobOrShare,
} from './mobileDownload'

describe('mobileDownload (WhatsApp WebView / Blob + navigator.share)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('mendeteksi WhatsApp In-App Browser dan perangkat seluler dengan benar', () => {
    expect(
      isMobileOrInAppBrowser(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 WhatsApp/2.24.6',
      ),
    ).toBe(true)
    expect(
      isMobileOrInAppBrowser(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36',
      ),
    ).toBe(true)
    expect(
      isMobileOrInAppBrowser(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
      ),
    ).toBe(false)
  })

  it('mengambil URL lintas-asal lewat fetch() -> Blob dan memakai navigator.share di seluler', async () => {
    const shareSpy = vi.fn().mockResolvedValue(undefined)
    const canShareSpy = vi.fn().mockReturnValue(true)
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) WhatsApp/2.24.6',
      maxTouchPoints: 5,
      share: shareSpy,
      canShare: canShareSpy,
    })

    const imgBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' })
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'image/jpeg' }),
      blob: () => Promise.resolve(imgBlob),
    })
    vi.stubGlobal('fetch', fetchSpy)

    const result = await downloadUrlViaBlobOrShare({
      url: 'https://media.neromoments.com/events/e1/album/photo-1.jpg',
      filename: 'foto-1.jpg',
      title: 'Foto Album',
    })

    expect(fetchSpy).toHaveBeenCalledWith(
      'https://media.neromoments.com/events/e1/album/photo-1.jpg',
      expect.objectContaining({ mode: 'cors', credentials: 'omit' }),
    )
    expect(canShareSpy).toHaveBeenCalledTimes(1)
    expect(shareSpy).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ ok: true, method: 'share' })
  })

  it('mengembalikan cancelled tanpa error bila pengguna menutup lembar share seluler', async () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Linux; Android 14) WhatsApp/2.24.6',
      maxTouchPoints: 5,
      canShare: () => true,
      share: () => Promise.reject(new DOMException('User cancelled', 'AbortError')),
    })

    const result = await saveBlobOrShare(new Blob(['ok'], { type: 'image/png' }), 'qr.png')
    expect(result).toEqual({ ok: true, method: 'cancelled' })
  })
})
