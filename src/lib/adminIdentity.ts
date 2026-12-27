/**
 * Normalisasi identitas masuk Admin: mendukung Email ATAU Nomor HP Indonesia
 * (WhatsApp) dengan satu input terpadu tanpa biaya SMS OTP.
 */

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const PHONE_ALLOWED_CHARS_RE = /^[+\d\s().-]+$/
const CANONICAL_ID_PHONE_RE = /^62\d{8,13}$/

export type ParsedAdminIdentifier =
  | { kind: 'email'; email: string }
  | { kind: 'phone'; phone: string }
  | { kind: 'invalid' }

export function isEmailIdentifier(raw: string): boolean {
  return EMAIL_RE.test(raw.trim().toLowerCase())
}

/**
 * Menormalkan nomor HP Indonesia ke format kanonik digit `62...`:
 * - `0812-3456-7890` -> `6281234567890`
 * - `+62 812 3456 7890` -> `6281234567890`
 * - `+62 0812 3456 7890` -> `6281234567890`
 * - `0062 812 3456 7890` -> `6281234567890`
 * - `6281234567890` -> `6281234567890`
 * - `81234567890` -> `6281234567890`
 *
 * Mengembalikan `null` jika bukan nomor HP Indonesia yang valid (mis. email,
 * memuat huruf, terlalu pendek < 10 digit, atau terlalu panjang > 15 digit).
 */
export function normalizeIndonesianPhone(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.includes('@')) return null
  if (!PHONE_ALLOWED_CHARS_RE.test(trimmed)) return null

  let digits = trimmed.replace(/\D/g, '')
  if (!digits) return null

  if (digits.startsWith('0062')) {
    digits = `62${digits.slice(4)}`
  } else if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`
  } else if (digits.startsWith('8') && digits.length >= 8 && digits.length <= 13) {
    digits = `62${digits}`
  }

  // Tangani kesalahan ketik umum `+62 0812...` -> `62812...`
  if (digits.startsWith('620')) {
    digits = `62${digits.slice(2).replace(/^0+/, '')}`
  }

  return CANONICAL_ID_PHONE_RE.test(digits) ? digits : null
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

/** Format tampilan ramah lokal Indonesia (`6281234567890` -> `0812-3456-7890`). */
export function formatIndonesianPhoneDisplay(canonicalPhone: string | null | undefined): string {
  const normalized = canonicalPhone ? normalizeIndonesianPhone(canonicalPhone) : null
  if (!normalized) return ''
  const local = `0${normalized.slice(2)}`
  return local.replace(/^(\d{4})(\d{4})(\d+)$/, '$1-$2-$3')
}
