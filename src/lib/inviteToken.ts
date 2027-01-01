import { normalizeIndonesianPhone } from './waInvite'
import { buildGuestQrPayload, parseGuestQrPayload } from './qrPipeline'

export {
  DEFAULT_PREVIEW_ROOT_DOMAIN,
  RESERVED_EVENT_SLUGS,
  buildEventSubdomainPreviewUrl,
  buildGuestInvitationUrl,
  buildGuestQrUrl,
  deriveRootDomainFromOrigin,
  generateEventSlug,
  getConfiguredPublicRootDomain,
  isPreviewOrLocalHostname,
  isValidEventSlug,
  normalizeEventSlug,
  normalizeRootDomain,
  resolveDisplayRootDomain,
  resolveEventVanitySlug,
  slugifySegment,
  type BuildGuestInvitationUrlOptions,
  type BuildGuestQrUrlOptions,
  type EventSlugSource,
} from './invitationUrl'

/** Payload QR kanonis (mendelegasikan ke `qrPipeline.ts`). */
export function qrPassPayload(inviteToken: string, eventSlug?: string | null): string {
  return buildGuestQrPayload({ token: inviteToken, eventSlug })
}

/** Ekstrak token dari payload QR (subdomain URL, legacy path URL, PNT:, pintu:, atau token mentah). */
export function extractInviteToken(raw: string): string | null {
  const parsed = parseGuestQrPayload(raw)
  return parsed.ok ? parsed.token : null
}

export function publicInvitationPath(token: string): string {
  return `/i/${encodeURIComponent(token)}`
}

export function publicInvitationUrl(token: string): string {
  if (typeof location === 'undefined') return publicInvitationPath(token)
  return `${location.origin}${publicInvitationPath(token)}`
}

export function publicInvitationQrPath(token: string): string {
  return `${publicInvitationPath(token)}?qr=1`
}

export function publicInvitationQrUrl(token: string): string {
  if (typeof location === 'undefined') return publicInvitationQrPath(token)
  return `${location.origin}${publicInvitationQrPath(token)}`
}

/** Normalisasi nomor WA Indonesia ke format `62…` untuk wa.me */
export function normalizeWaPhone(raw: string): string | null {
  return normalizeIndonesianPhone(raw)
}
