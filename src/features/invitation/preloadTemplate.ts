/**
 * Pra-muat chunk template aktif & pra-dekode GPU gambar sampul/ornamen di atas lipatan
 * sebelum frame 1 koreografi masuk atau tirai "Buka Undangan" berputar.
 *
 * Selalu dibatasi cap ketat (`maxWaitMs = 400ms`) agar jaringan lambat (3G) tidak pernah
 * memblokir tamu membuka undangan.
 */
import type { PublicInvitationData } from '../../data/public-invitation'
import { PREDECODE_MAX_WAIT_MS } from './motion'

export const PALEMBANG_ABOVE_FOLD_ASSETS: readonly string[] = [
  '/templates/palembang-papercut/02-top-arch.webp',
  '/templates/palembang-papercut/05-bottom-limas.webp',
  '/templates/palembang-papercut/03-side-left.webp',
  '/templates/palembang-papercut/04-side-right.webp',
  '/templates/palembang-papercut/12-clouds-awan.webp',
  '/templates/palembang-papercut/14-hanging-tassels.webp',
  '/templates/palembang-papercut/06-corner-flora-l.webp',
  '/templates/palembang-papercut/07-corner-flora-r.webp',
]

function resolveActiveTemplateKey(raw: string | null | undefined): 'ivory' | 'keraton' | 'palembang' {
  const clean = (raw ?? '').trim().toLowerCase()
  if (clean === 'palembang-papercut') return 'palembang'
  if (clean === 'keraton-noir-25d') return 'keraton'
  return 'ivory'
}

export function preloadInvitationTemplateChunk(rawTemplateId: string | null | undefined): void {
  const key = resolveActiveTemplateKey(rawTemplateId)
  if (key === 'palembang') {
    void import('./templates/PalembangPapercutTemplate')
    return
  }
  if (key === 'keraton') {
    void import('./templates/KeratonNoir25dTemplate')
    return
  }
  void import('./templates/IvoryEditorialTemplate')
}

const preloadedImageUrls = new Set<string>()
const decodedImageCache = new Map<string, Promise<void>>()

function isFetchableImageUrl(url: string): boolean {
  return Boolean(url) && (/^https?:\/\//i.test(url) || url.startsWith('/'))
}

function predecodeSingleImage(url: string): Promise<void> {
  if (!isFetchableImageUrl(url) || typeof Image === 'undefined') {
    return Promise.resolve()
  }
  const existing = decodedImageCache.get(url)
  if (existing) return existing

  const promise = new Promise<void>((resolve) => {
    try {
      const img = new Image()
      img.decoding = 'async'
      img.src = url
      if (typeof img.decode === 'function') {
        img
          .decode()
          .then(() => resolve())
          .catch(() => resolve())
      } else if (img.complete) {
        resolve()
      } else {
        img.onload = () => resolve()
        img.onerror = () => resolve()
      }
    } catch {
      resolve()
    }
  })

  decodedImageCache.set(url, promise)
  return promise
}

/**
 * Pra-dekode sekumpulan URL gambar ke memori GPU sebelum animasi dimulai,
 * dengan batas waktu ketat (`maxWaitMs`, default 400ms) agar jaringan lambat tidak menghalangi.
 */
export function predecodeImageUrls(
  urls: readonly (string | null | undefined)[],
  maxWaitMs: number = PREDECODE_MAX_WAIT_MS,
): Promise<void> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve()
  }
  const unique = Array.from(
    new Set(urls.filter((u): u is string => typeof u === 'string' && isFetchableImageUrl(u.trim())).map((u) => u.trim())),
  )
  if (unique.length === 0) return Promise.resolve()

  const allDecoded = Promise.all(unique.map((u) => predecodeSingleImage(u))).then(() => undefined)
  if (maxWaitMs <= 0) return allDecoded

  return new Promise<void>((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      resolve()
    }
    const timer = window.setTimeout(finish, maxWaitMs)
    void allDecoded.then(finish)
  })
}

function preloadImageUrl(url: string, highPriority = false): void {
  if (!isFetchableImageUrl(url) || preloadedImageUrls.has(url)) return
  preloadedImageUrls.add(url)

  try {
    if (typeof document !== 'undefined' && document.head) {
      const link = document.createElement('link')
      link.rel = 'preload'
      link.as = 'image'
      link.href = url
      if (highPriority) {
        link.setAttribute('fetchpriority', 'high')
      }
      document.head.appendChild(link)
    }
    void predecodeSingleImage(url)
  } catch {
    /* abaikan bila preload gambar dibatasi */
  }
}

export function preloadInvitationHeroAsset(data: PublicInvitationData): void {
  if (typeof window === 'undefined') return
  const templateKey = resolveActiveTemplateKey(data.event.invitationTemplate)
  const cfg = data.event.invitationConfig as Record<string, unknown> | undefined
  const cover =
    cfg && typeof cfg.cover === 'object' && cfg.cover !== null
      ? (cfg.cover as Record<string, unknown>)
      : null
  const defaultShowcaseHero =
    templateKey === 'ivory'
      ? '/placeholder-bride-photo/potrait-2.webp'
      : '/placeholder-bride-photo/potrait-4.webp'
  const heroCandidate =
    (typeof cover?.heroPhotoUrl === 'string' && cover.heroPhotoUrl.trim()) ||
    data.event.welcomeBackdropUrls[0] ||
    defaultShowcaseHero

  preloadImageUrl(heroCandidate, true)

  if (templateKey === 'palembang') {
    PALEMBANG_ABOVE_FOLD_ASSETS.forEach((assetUrl, idx) => {
      preloadImageUrl(assetUrl, idx < 2)
    })
  }
}
