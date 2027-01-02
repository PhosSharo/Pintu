/**
 * Utilitas unduh berkas ramah WhatsApp In-App Browser (WebView) & peramban seluler.
 *
 * - Tidak pernah mengandalkan `<a href="https://cross-origin..." download>` polos yang
 *   diabaikan oleh browser iOS Safari / Android WebView WhatsApp.
 * - Selalu mengambil berkas lintas-asal via `fetch()` -> `Blob`.
 * - Pada peramban seluler / in-app WebView, mencoba `navigator.share({ files })` terlebih
 *   dahulu bila didukung (`navigator.canShare`), lalu jatuh aman ke unduhan `Blob` object URL.
 */

const MOBILE_OR_INAPP_UA_RE =
  /WhatsApp|FBAN|FBAV|Instagram|Line\/|MicroMessenger|Android|iPhone|iPad|iPod/i

export type SaveBlobMethod = 'share' | 'cancelled' | 'download'

export interface SaveBlobResult {
  ok: boolean
  method: SaveBlobMethod
}

export function isMobileOrInAppBrowser(userAgent?: string): boolean {
  const ua =
    userAgent ??
    (typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string'
      ? navigator.userAgent
      : '')
  if (MOBILE_OR_INAPP_UA_RE.test(ua)) return true
  if (
    typeof navigator !== 'undefined' &&
    typeof window !== 'undefined' &&
    navigator.maxTouchPoints > 0 &&
    window.innerWidth > 0 &&
    window.innerWidth < 900
  ) {
    return true
  }
  return false
}

async function tryShareBlobFile(
  blob: Blob,
  filename: string,
  title?: string,
): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.share !== 'function' ||
    typeof File === 'undefined'
  ) {
    return 'unsupported'
  }
  try {
    const file = new File([blob], filename, {
      type: blob.type || 'application/octet-stream',
    })
    if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
      return 'unsupported'
    }
    await navigator.share({
      files: [file],
      title: title || filename,
    })
    return 'shared'
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'cancelled'
    }
    if (err && typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError') {
      return 'cancelled'
    }
    return 'unsupported'
  }
}

function triggerBlobObjectDownload(blob: Blob, filename: string, revokeAfterMs = 10_000): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return false
  }
  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = filename
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), revokeAfterMs)
  return true
}

/**
 * Menyimpan `Blob` ke perangkat pengguna:
 * - Seluler / WA WebView: prioritaskan `navigator.share({ files })`, fallback ke unduhan Blob URL.
 * - Desktop: langsung unduh Blob URL, fallback ke `navigator.share` bila perlu.
 */
export async function saveBlobOrShare(
  blob: Blob,
  filename: string,
  opts?: { title?: string; preferShareOnMobile?: boolean; revokeAfterMs?: number },
): Promise<SaveBlobResult> {
  const preferShare = opts?.preferShareOnMobile !== false && isMobileOrInAppBrowser()

  if (preferShare) {
    const shared = await tryShareBlobFile(blob, filename, opts?.title)
    if (shared === 'shared') return { ok: true, method: 'share' }
    if (shared === 'cancelled') return { ok: true, method: 'cancelled' }
  }

  const downloaded = triggerBlobObjectDownload(blob, filename, opts?.revokeAfterMs ?? 10_000)
  if (downloaded) {
    return { ok: true, method: 'download' }
  }

  if (!preferShare) {
    const shared = await tryShareBlobFile(blob, filename, opts?.title)
    if (shared === 'shared') return { ok: true, method: 'share' }
    if (shared === 'cancelled') return { ok: true, method: 'cancelled' }
  }

  return { ok: false, method: 'download' }
}

/**
 * Mengunduh URL lintas-asal (mis. foto Cloudflare R2 Album Acara) menggunakan
 * `fetch()` -> `Blob` -> `saveBlobOrShare()` alih-alih `<a download>` polos.
 */
export async function downloadUrlViaBlobOrShare(params: {
  url: string
  filename: string | ((contentType: string | null, blobType: string) => string)
  title?: string
  signal?: AbortSignal
}): Promise<SaveBlobResult> {
  const response = await fetch(params.url, {
    mode: 'cors',
    credentials: 'omit',
    signal: params.signal,
  })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`)
  }
  const blob = await response.blob()
  const resolvedName =
    typeof params.filename === 'function'
      ? params.filename(response.headers.get('content-type'), blob.type)
      : params.filename
  return saveBlobOrShare(blob, resolvedName, { title: params.title })
}
