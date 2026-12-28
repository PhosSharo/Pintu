import { normalizeIndonesianPhone } from './waInvite'

/** Payload QR ballroom: `PNT:<invite_token>` (≈12 karakter total untuk QR v1). */
export function qrPassPayload(inviteToken: string): string {
  return `PNT:${inviteToken}`
}

/** Terima `PNT:<token>` atau token mentah dari pemindai / keyboard-wedge. */
export function extractInviteToken(raw: string): string | null {
  const v = raw.trim()
  if (!v) return null
  const pnt = v.match(/^PNT:(.+)$/i)
  if (pnt) return pnt[1].trim()
  if (/^[A-Za-z0-9_-]{6,16}$/.test(v)) return v
  return null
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