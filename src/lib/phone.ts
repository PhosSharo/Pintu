/**
 * Utilitas normalisasi nomor HP Indonesia & helper akses Pengantin (shared frontend).
 *
 * Selaras 100% dengan `supabase/functions/_shared/phone.ts` sehingga format
 * yang disimpan WO, divalidasi di server, dan dipakai saat login selalu deterministik.
 */

const PHONE_ALLOWED_CHARS_RE = /^[+\d\s().\-–—/]+$/
const CANONICAL_ID_PHONE_RE = /^62\d{8,13}$/
const COUPLE_PIN_RE = /^\d{6}$/

export const COUPLE_INTERNAL_EMAIL_DOMAIN = 'internal.neromoments.com'
export const COUPLE_PIN_LENGTH = 6

/**
 * Menormalkan nomor HP Indonesia secara deterministik ke format kanonik `62...` (10–15 digit):
 * - Menghapus spasi, tanda hubung, tanda kurung, titik, garis miring, & karakter non-digit
 * - Menghapus `+` awal dan mengonversi awalan `0` / `0062` / `8...` menjadi `62...`
 * - Menangani salah ketik umum `+62 0812...` -> `62812...`
 * - Menolak email, string berhuruf, nomor non-Indonesia (mis. `+1...`), atau panjang di luar 10–15 digit
 */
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

  // Tangani kesalahan ketik umum `+62 0812...` -> `62812...`
  if (digits.startsWith('620')) {
    digits = `62${digits.slice(2).replace(/^0+/, '')}`
  }

  return CANONICAL_ID_PHONE_RE.test(digits) ? digits : null
}

export function isValidIndonesianPhone(raw: string | null | undefined): boolean {
  return normalizeIndonesianPhone(raw) !== null
}

/** Format tampilan ramah lokal Indonesia (`6281234567890` -> `0812-3456-7890`). */
export function formatIndonesianPhoneDisplay(canonicalPhone: string | null | undefined): string {
  const normalized = normalizeIndonesianPhone(canonicalPhone)
  if (!normalized) return ''
  const local = `0${normalized.slice(2)}`
  return local.replace(/^(\d{4})(\d{4})(\d+)$/, '$1-$2-$3')
}

/** Email Auth internal deterministik per acara (tidak pernah ditampilkan ke pengantin). */
export function buildCoupleInternalAuthEmail(eventId: string): string {
  const clean = eventId.trim().toLowerCase()
  if (!clean) throw new Error('ID acara tidak valid.')
  return `couple.${clean}@${COUPLE_INTERNAL_EMAIL_DOMAIN}`
}

/** Validasi PIN numerik 6 digit untuk login Pengantin. */
export function isValidCouplePin(raw: string | null | undefined): boolean {
  return COUPLE_PIN_RE.test((raw ?? '').trim())
}

/**
 * Menyusun pesan WhatsApp berbahasa Indonesia yang sopan untuk dikirim WO ke pengantin
 * setelah membuat akses atau mereset PIN.
 */
export function buildCoupleWhatsappShareMessage(params: {
  eventName: string
  portalUrl: string
  phone: string
  pin: string
}): string {
  const displayPhone = formatIndonesianPhoneDisplay(params.phone) || params.phone.trim()
  const cleanName = params.eventName.trim() || 'Acara Anda'
  const cleanUrl = params.portalUrl.trim()
  const cleanPin = params.pin.trim()

  return [
    `Halo Kak, berikut akses Portal Pengantin NERO untuk *${cleanName}* ✨`,
    '',
    `🔗 Link Portal: ${cleanUrl}`,
    `📱 Nomor HP: ${displayPhone}`,
    `🔑 PIN Masuk: *${cleanPin}*`,
    '',
    'Silakan masuk menggunakan Nomor HP dan PIN di atas untuk mengelola daftar tamu, melihat ucapan, galeri foto, serta Studio Undangan.',
    'Demi keamanan, PIN ini bisa diganti langsung di dalam Portal Pengantin kapan saja.',
  ].join('\n')
}

/** Tautan 1-ketuk `https://wa.me/62...` berisi pesan akses Portal Pengantin. */
export function buildCoupleWhatsappUrl(params: {
  eventName: string
  portalUrl: string
  phone: string
  pin: string
}): string | null {
  const normalized = normalizeIndonesianPhone(params.phone)
  if (!normalized) return null
  const text = buildCoupleWhatsappShareMessage({ ...params, phone: normalized })
  return `https://wa.me/${normalized}?text=${encodeURIComponent(text)}`
}
