/**
 * Normalisasi identitas masuk Admin: mendukung Email ATAU Nomor HP Indonesia
 * (WhatsApp) dengan satu input terpadu tanpa biaya SMS OTP.
 */
import {
  formatIndonesianPhoneDisplay,
  normalizeIndonesianPhone,
} from './phone'

export { formatIndonesianPhoneDisplay, normalizeIndonesianPhone }

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export type ParsedAdminIdentifier =
  | { kind: 'email'; email: string }
  | { kind: 'phone'; phone: string }
  | { kind: 'invalid' }

export function isEmailIdentifier(raw: string): boolean {
  return EMAIL_RE.test(raw.trim().toLowerCase())
}

/** Mendeteksi apakah input pengguna adalah Email, Nomor HP Indonesia, atau tidak valid. */
export function parseAdminIdentifier(raw: string): ParsedAdminIdentifier {
  const trimmed = raw.trim()
  if (!trimmed) return { kind: 'invalid' }

  if (trimmed.includes('@')) {
    const email = trimmed.toLowerCase()
    return EMAIL_RE.test(email) ? { kind: 'email', email } : { kind: 'invalid' }
  }

  const phone = normalizeIndonesianPhone(trimmed)
  if (phone) return { kind: 'phone', phone }

  return { kind: 'invalid' }
}

/** Email internal deterministik untuk akun admin berbasis nomor HP (tanpa SMS). */
export function buildPhoneAuthEmail(canonicalPhone: string): string {
  return `wa.${canonicalPhone}@pintu.local`
}
