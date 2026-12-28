/**
 * Pra-muat chunk template aktif & gambar sampul hero seketika setelah
 * `fetch_public_invitation` tiba — menghilangkan waterfall berlapis pada HP tamu.
 */
import type { PublicInvitationData } from '../../data/public-invitation'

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

function preloadImageUrl(url: string, highPriority = false): void {
  if (!url || preloadedImageUrls.has(url)) return
  if (!/^https?:\/\//i.test(url) && !url.startsWith('/')) return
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
    if (typeof Image !== 'undefined') {
      const img = new Image()
      img.decoding = 'async'
      img.src = url
    }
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
      ? '/placeholder-bride-photo/potrait-2.jpg'
      : '/placeholder-bride-photo/potrait-4.jpg'
  const heroCandidate =
    (typeof cover?.heroPhotoUrl === 'string' && cover.heroPhotoUrl.trim()) ||
    data.event.welcomeBackdropUrls[0] ||
    defaultShowcaseHero

  preloadImageUrl(heroCandidate, true)

  if (templateKey === 'palembang') {
    preloadImageUrl('/templates/palembang-papercut/02-top-arch.webp', false)
    preloadImageUrl('/templates/palembang-papercut/05-bottom-limas.webp', false)
  }
}
