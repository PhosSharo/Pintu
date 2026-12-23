const MAX_SLUG_LENGTH = 80

/**
 * Menormalkan teks bebas menjadi slug URL-safe huruf kecil (mis. "Shefa & Adel" -> "shefa-adel").
 */
export function normalizeAlbumSlug(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, '')
}
