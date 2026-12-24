import { normalizeAlbumSlug } from './slug'

const EVENT_TITLE_PREFIXES = [
  'pernikahan',
  'resepsi',
  'akad nikah',
  'akad',
  'the wedding of',
  'wedding of',
  'walimatul ursy',
  'walimatul',
  'acara',
] as const

/**
 * Menghapus awalan acara berbahasa Indonesia/Inggris agar monogram diambil dari nama pasangan.
 */
export function stripEventTitlePrefixes(title: string): string {
  let rest = title.trim()
  if (!rest) return rest

  let changed = true
  while (changed) {
    changed = false
    const lower = rest.toLowerCase()
    for (const prefix of EVENT_TITLE_PREFIXES) {
      if (lower.startsWith(`${prefix} `)) {
        rest = rest.slice(prefix.length).trim()
        changed = true
        break
      }
    }
  }
  return rest
}

/**
 * Monogram dua huruf untuk segel lilin & sampul (mis. "Pernikahan Armando & Saputra" -> "AS").
 */
export function extractEventMonogram(title: string): string {
  const core = stripEventTitlePrefixes(title)
  if (!core) return 'AA'

  const pairParts = core
    .split(/\s*(?:&|\+|dan)\s*/i)
    .map((part) => part.trim())
    .filter(Boolean)

  if (pairParts.length >= 2) {
    const a = pairParts[0].replace(/[^A-Za-zÀ-ÿ]/g, '')[0]
    const b = pairParts[1].replace(/[^A-Za-zÀ-ÿ]/g, '')[0]
    if (a && b) return `${a}${b}`.toUpperCase()
  }

  const words = core
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-zÀ-ÿ]/g, ''))
    .filter((w) => w.length > 0)

  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase()
  }
  if (words.length === 1 && words[0].length >= 2) {
    return words[0].slice(0, 2).toUpperCase()
  }
  return 'AA'
}

/**
 * Menyusun path relatif menuju Album Acara dari Kartu Akses Tamu (`/i/:token`)
 * agar `PublicAlbumScreen` otomatis mengisi nama tamu dan menautkan `guest_id`.
 */
export function buildInvitationAlbumUrl(
  albumSlug: string | null | undefined,
  inviteToken?: string | null,
): string | null {
  const cleanSlug = albumSlug ? normalizeAlbumSlug(albumSlug) : ''
  if (!cleanSlug) return null
  const cleanToken = inviteToken?.trim() ?? ''
  if (!cleanToken) return `/a/${cleanSlug}`
  return `/a/${cleanSlug}?invite=${encodeURIComponent(cleanToken)}`
}
