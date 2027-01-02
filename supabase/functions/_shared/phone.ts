// Shared Edge Function utilities: Indonesian phone normalization, deterministic
// internal couple email, cryptographic 6-digit PIN generation, and auth user lookup.
// Mirrors `src/lib/phone.ts` so frontend and server stay 100% consistent.

const PHONE_ALLOWED_CHARS_RE = /^[+\d\s().\-–—/]+$/
const CANONICAL_ID_PHONE_RE = /^62\d{8,13}$/
const COUPLE_PIN_RE = /^\d{6}$/

export const COUPLE_INTERNAL_EMAIL_DOMAIN = 'internal.neromoments.com'

export function normalizeIndonesianPhone(raw: string | null | undefined): string | null {
  if (!raw) return null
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

  // Handle common typo `+62 0812...` -> `62812...`
  if (digits.startsWith('620')) {
    digits = `62${digits.slice(2).replace(/^0+/, '')}`
  }

  return CANONICAL_ID_PHONE_RE.test(digits) ? digits : null
}

export function buildCoupleInternalAuthEmail(eventId: string): string {
  return `couple.${eventId.trim().toLowerCase()}@${COUPLE_INTERNAL_EMAIL_DOMAIN}`
}

export function isValidCouplePin(raw: string | null | undefined): boolean {
  return COUPLE_PIN_RE.test((raw ?? '').trim())
}

/** Generates a cryptographically secure, unbiased 6-digit numeric PIN (`100000`..`999999`). */
export function generateCouplePin(): string {
  // Use rejection sampling over uint32 for uniform range [100000, 999999] (900,000 values)
  // so the PIN never starts with a confusing leading zero while keeping full 6-digit numeric usability.
  const range = 900_000
  const maxUnbiased = Math.floor(0x1_0000_0000 / range) * range
  const buf = new Uint32Array(1)
  while (true) {
    crypto.getRandomValues(buf)
    if (buf[0] < maxUnbiased) {
      return String(100_000 + (buf[0] % range))
    }
  }
}

export function clientIp(req: Request): string {
  const cfIp = req.headers.get('cf-connecting-ip')?.trim()
  if (cfIp) return cfIp
  const realIp = req.headers.get('x-real-ip')?.trim()
  if (realIp) return realIp
  const forwarded = req.headers.get('x-forwarded-for')
  if (forwarded) {
    const parts = forwarded.split(',').map((s) => s.trim()).filter(Boolean)
    if (parts.length > 0) return parts[parts.length - 1]
  }
  return 'unknown'
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/** Finds an existing Auth user ID by exact email (case-insensitive) to prevent duplicate accounts. */
export async function findAuthUserIdByEmail(
  admin: {
    auth: {
      admin: {
        listUsers: (opts: { page: number; perPage: number }) => Promise<{
          data: { users: { id: string; email?: string | null }[] } | null
          error: unknown
        }>
      }
    }
  },
  email: string,
): Promise<string | null> {
  const target = email.trim().toLowerCase()
  if (!target) return null
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 })
    if (error || !data) return null
    const hit = data.users.find((u) => (u.email ?? '').trim().toLowerCase() === target)
    if (hit) return hit.id
    if (data.users.length < 200) return null
  }
  return null
}
