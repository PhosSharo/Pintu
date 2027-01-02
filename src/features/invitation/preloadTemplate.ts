/**
 * Pra-muat chunk template aktif & pra-dekode GPU gambar sampul/ornamen di atas lipatan
 * sebelum layar muat NERO memudar keluar ke undangan terhidrasi.
 *
 * - Batas tunggu gerbang muat utama: `INVITATION_HERO_DECODE_TIMEOUT_MS = 1800ms`
 *   agar foto sampul terdekode tajam lewat `img.decode()`, namun jaringan seluler lambat
 *   tidak pernah menggantung layar tamu.
 */
import type { PublicInvitationData } from '../../data/public-invitation'
import { PREDECODE_MAX_WAIT_MS } from './motion'

export const INVITATION_HERO_DECODE_TIMEOUT_MS = 1800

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

/** Mengunduh hanya 1 chunk template aktif yang ditetapkan untuk acara ini. */
export function loadInvitationTemplateChunk(rawTemplateId: string | null | undefined): Promise<void> {
  const key = resolveActiveTemplateKey(rawTemplateId)
  if (key === 'palembang') {
    return import('./templates/PalembangPapercutTemplate').then(() => undefined)
  }
  if (key === 'keraton') {
    return import('./templates/KeratonNoir25dTemplate').then(() => undefined)
  }
  return import('./templates/IvoryEditorialTemplate').then(() => undefined)
}

export function preloadInvitationTemplateChunk(rawTemplateId: string | null | undefined): void {
  void import('./InvitationPreloader').catch(() => undefined)
  void loadInvitationTemplateChunk(rawTemplateId).catch(() => undefined)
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
 * dengan batas waktu ketat (`maxWaitMs`) agar jaringan lambat tidak menghalangi.
 */
export function predecodeImageUrls(
  urls: readonly (string | null | undefined)[],
  maxWaitMs: number = PREDECODE_MAX_WAIT_MS,
): Promise<void> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve()
  }
  const unique = Array.from(
    new Set(
      urls
        .filter((u): u is string => typeof u === 'string' && isFetchableImageUrl(u.trim()))
        .map((u) => u.trim()),
    ),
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

/** Menentukan URL gambar sampul/hero utama untuk pra-muat & gerbang anti-glitch. */
export function resolveInvitationPrimaryHeroUrl(data: PublicInvitationData): string {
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
  return (
    (typeof cover?.heroPhotoUrl === 'string' && cover.heroPhotoUrl.trim()) ||
    data.event.welcomeBackdropUrls[0] ||
    defaultShowcaseHero
  )
}

export function preloadInvitationHeroAsset(data: PublicInvitationData): void {
  if (typeof window === 'undefined') return
  const templateKey = resolveActiveTemplateKey(data.event.invitationTemplate)
  const heroCandidate = resolveInvitationPrimaryHeroUrl(data)

  preloadImageUrl(heroCandidate, true)

  if (templateKey === 'palembang') {
    PALEMBANG_ABOVE_FOLD_ASSETS.forEach((assetUrl, idx) => {
      preloadImageUrl(assetUrl, idx < 2)
    })
  }
}

/**
 * Menahan gerbang muat Undangan Digital sampai:
 * 1. Chunk `InvitationRenderer` + 1 chunk template aktif selesai diunduh (nol loader ganda).
 * 2. Gambar sampul/hero utama selesai didekode GPU (`img.decode()`) dengan batas aman 1,8 detik.
 */
export async function waitForInvitationAssetsReady(
  data: PublicInvitationData,
  opts?: { quickQr?: boolean; timeoutMs?: number },
): Promise<void> {
  if (opts?.quickQr) return
  const timeoutMs = opts?.timeoutMs ?? INVITATION_HERO_DECODE_TIMEOUT_MS
  const templateKey = resolveActiveTemplateKey(data.event.invitationTemplate)
  const primaryHero = resolveInvitationPrimaryHeroUrl(data)
  const urlsToDecode =
    templateKey === 'palembang'
      ? [primaryHero, PALEMBANG_ABOVE_FOLD_ASSETS[0], PALEMBANG_ABOVE_FOLD_ASSETS[1]]
      : [primaryHero]

  await Promise.all([
    import('./InvitationRenderer').catch(() => undefined),
    loadInvitationTemplateChunk(data.event.invitationTemplate).catch(() => undefined),
    predecodeImageUrls(urlsToDecode, timeoutMs),
  ])
}
