/**
 * Skema Undangan Digital NERO (v2) — kompatibel mundur 100% dengan `invitation_config` lama.
 *
 * Mencakup:
 * - Katalog template terkurasi (2 Basic aktif: Ivory Editorial & Keraton Royal + 1 Premium 2.5D: Palembang Royal Papercut)
 * - Fallback aman untuk ID template legacy (`sage-botanika` -> `ivory-editorial`)
 * - Hidrasi cerdas dari JSON kosong `{}` maupun field v1 (`coupleNames`, `venueName`, dll.)
 * - Validasi hak akses template, kuota foto galeri, & mode video
 * - Resolusi latar desktop/lanskap (`desktopBackdropUrl` -> galeri pasangan -> lanskap bawaan template)
 * - Sanitasi tautan YouTube/Vimeo ramah privasi (`youtube-nocookie.com` & `player.vimeo.com?dnt=1`)
 * - Generator berkas kalender `.ics` (RFC 5545) untuk tombol "Simpan ke Kalender"
 */
import { formatDate, formatTableBadgeLabel } from '../../lib/format'
import type { InvitationConfig, InvitationVideoMode } from '../../data/types'

export { formatTableBadgeLabel }

export type InvitationTemplateId =
  | 'ivory-editorial'
  | 'keraton-noir-25d'
  | 'palembang-papercut'

export type InvitationTemplateTier = 'basic' | 'premium'

export type InvitationFontPairing = 'editorial-serif' | 'romantic-soft' | 'modern-sans'

export type InvitationCoverScrim = 'soft' | 'dramatic' | 'light'

export type InvitationSectionId =
  | 'quote'
  | 'couple'
  | 'countdown'
  | 'schedules'
  | 'video'
  | 'story'
  | 'gallery'
  | 'qr'
  | 'album'
  | 'gift'
  | 'wishes'

export type StudioEditableTarget = 'cover' | 'style' | 'music' | 'assets' | InvitationSectionId

export interface AccentPreset {
  id: string
  label: string
  hex: string
}

export interface InvitationTemplateMeta {
  id: InvitationTemplateId
  name: string
  tier: InvitationTemplateTier
  tagline: string
  description: string
  defaultAccent: string
  swatches: {
    canvas: string
    surface: string
    ink: string
    accent: string
  }
  accentPresets: readonly AccentPreset[]
  supports25dAssets?: boolean
}

export const BASIC_TEMPLATE_IDS: readonly InvitationTemplateId[] = [
  'ivory-editorial',
  'keraton-noir-25d',
]

export const ALL_TEMPLATE_IDS: readonly InvitationTemplateId[] = [
  'ivory-editorial',
  'keraton-noir-25d',
  'palembang-papercut',
]

export interface TemplateShowcaseMedia {
  thumbnail: string
  hero: string
  secondary: string
  desktopBackdrop: string
  bride: string
  groom: string
  storyPhotos: readonly [string, string, string]
  gallery: readonly {
    id: string
    url: string
    caption: string
    aspect: 'portrait' | 'landscape'
  }[]
}

export const TEMPLATE_SHOWCASE_MEDIA: Record<InvitationTemplateId, TemplateShowcaseMedia> = {
  'ivory-editorial': {
    thumbnail: '/placeholder-bride-photo/potrait-2.jpg',
    hero: '/placeholder-bride-photo/potrait-2.jpg',
    secondary: '/placeholder-bride-photo/lanscape-1.jpg',
    desktopBackdrop: '/placeholder-bride-photo/lanscape-1.jpg',
    bride: '/placeholder-bride-photo/potrait-2.jpg',
    groom: '/placeholder-bride-photo/lanscape-1.jpg',
    storyPhotos: [
      '/placeholder-bride-photo/lanscape-1.jpg',
      '/placeholder-bride-photo/potrait-2.jpg',
      '/placeholder-bride-photo/lanscape-2.jpg',
    ],
    gallery: [
      {
        id: 'showcase-iv-1',
        url: '/placeholder-bride-photo/potrait-2.jpg',
        caption: 'Langkah tenang di teras bersejarah',
        aspect: 'portrait',
      },
      {
        id: 'showcase-iv-2',
        url: '/placeholder-bride-photo/lanscape-1.jpg',
        caption: 'Hembusan angin pantai dalam monokrom',
        aspect: 'landscape',
      },
      {
        id: 'showcase-iv-3',
        url: '/placeholder-bride-photo/lanscape-2.jpg',
        caption: 'Sorak bahagia bersama sahabat tercinta',
        aspect: 'landscape',
      },
      {
        id: 'showcase-iv-4',
        url: '/placeholder-bride-photo/potrait-1.jpg',
        caption: 'Cahaya senja yang abadi',
        aspect: 'portrait',
      },
    ],
  },
  'keraton-noir-25d': {
    thumbnail: '/placeholder-bride-photo/potrait-4.jpg',
    hero: '/placeholder-bride-photo/potrait-4.jpg',
    secondary: '/placeholder-bride-photo/lanscape-3.jpg',
    desktopBackdrop: '/placeholder-bride-photo/lanscape-3.jpg',
    bride: '/placeholder-bride-photo/potrait-4.jpg',
    groom: '/placeholder-bride-photo/lanscape-3.jpg',
    storyPhotos: [
      '/placeholder-bride-photo/potrait-4.jpg',
      '/placeholder-bride-photo/lanscape-3.jpg',
      '/placeholder-bride-photo/potrait-2.jpg',
    ],
    gallery: [
      {
        id: 'showcase-kr-1',
        url: '/placeholder-bride-photo/potrait-4.jpg',
        caption: 'Dalam teduhnya malam tropis',
        aspect: 'portrait',
      },
      {
        id: 'showcase-kr-2',
        url: '/placeholder-bride-photo/lanscape-3.jpg',
        caption: 'Dansa pertama di bawah kilau keemasan',
        aspect: 'landscape',
      },
      {
        id: 'showcase-kr-3',
        url: '/placeholder-bride-photo/potrait-2.jpg',
        caption: 'Keanggunan klasik yang abadi',
        aspect: 'portrait',
      },
      {
        id: 'showcase-kr-4',
        url: '/placeholder-bride-photo/lanscape-1.jpg',
        caption: 'Monokrom penuh makna',
        aspect: 'landscape',
      },
    ],
  },
  'palembang-papercut': {
    thumbnail: '/placeholder-bride-photo/potrait-4.jpg',
    hero: '/placeholder-bride-photo/potrait-4.jpg',
    secondary: '/placeholder-bride-photo/lanscape-3.jpg',
    desktopBackdrop: '/placeholder-bride-photo/lanscape-3.jpg',
    bride: '/placeholder-bride-photo/potrait-2.jpg',
    groom: '/placeholder-bride-photo/potrait-1.jpg',
    storyPhotos: [
      '/placeholder-bride-photo/potrait-1.jpg',
      '/placeholder-bride-photo/lanscape-3.jpg',
      '/placeholder-bride-photo/potrait-2.jpg',
    ],
    gallery: [
      {
        id: 'showcase-plg-1',
        url: '/placeholder-bride-photo/potrait-4.jpg',
        caption: 'Langkah anggun berbalut kehangatan adat',
        aspect: 'portrait',
      },
      {
        id: 'showcase-plg-2',
        url: '/placeholder-bride-photo/lanscape-3.jpg',
        caption: 'Cahaya keemasan di malam resepsi',
        aspect: 'landscape',
      },
      {
        id: 'showcase-plg-3',
        url: '/placeholder-bride-photo/potrait-1.jpg',
        caption: 'Janji suci dalam teduhnya doa keluarga',
        aspect: 'portrait',
      },
      {
        id: 'showcase-plg-4',
        url: '/placeholder-bride-photo/potrait-2.jpg',
        caption: 'Tawa bahagia bersama sahabat terdekat',
        aspect: 'portrait',
      },
    ],
  },
}

export const INVITATION_TEMPLATES: readonly InvitationTemplateMeta[] = [
  {
    id: 'ivory-editorial',
    name: 'Ivory Editorial',
    tier: 'basic',
    tagline: 'Editorial majalah Vogue & Kinfolk yang abadi',
    description:
      'Fotografi editorial penuh layar dengan tipografi Bodoni Moda tajam, tata letak asimetris berkelas, dan kartu QR bergaya tiket pameran.',
    defaultAccent: '#9E8356',
    swatches: {
      canvas: '#F8F5F0',
      surface: '#FFFFFF',
      ink: '#161513',
      accent: '#9E8356',
    },
    accentPresets: [
      { id: 'champagne', label: 'Sampanye Editorial', hex: '#9E8356' },
      { id: 'obsidian', label: 'Obsidian Monokrom', hex: '#23201D' },
      { id: 'rosewood', label: 'Mawar Klasik', hex: '#8A5258' },
      { id: 'navy', label: 'Biru Pusaka', hex: '#24384E' },
    ],
  },
  {
    id: 'keraton-noir-25d',
    name: 'Keraton Royal',
    tier: 'basic',
    tagline: 'Panggung obsidian mewah, tirai teater & kilau emas',
    description:
      'Pembukaan fotografi full-bleed sinematik dengan tirai teater 2-panel, paralaks kedalaman 2.5D, partikel emas melayang, dan VIP Gold Boarding Pass QR.',
    defaultAccent: '#D8B779',
    swatches: {
      canvas: '#090B0A',
      surface: '#141715',
      ink: '#F5EFE4',
      accent: '#D8B779',
    },
    accentPresets: [
      { id: 'champagne-gold', label: 'Emas Sampanye', hex: '#D8B779' },
      { id: 'rose-gold', label: 'Mawar Keemasan', hex: '#D49A89' },
      { id: 'platinum', label: 'Perak Platinum', hex: '#C2CCD0' },
      { id: 'amber-bronze', label: 'Perunggu Keraton', hex: '#C98F5B' },
    ],
    supports25dAssets: true,
  },
  {
    id: 'palembang-papercut',
    name: 'Palembang Royal Papercut',
    tier: 'premium',
    tagline: 'Fotografi mempelai berbingkai papercut 2.5D — Rumah Limas, Aesan Gede & songket emas',
    description:
      'Panggung 2.5D adat Palembang berlapis — fotografi mempelai berbingkai lengkung Aesan Gede, Rumah Limas, karusel 3D & VIP QR Pass songket emas',
    defaultAccent: '#C9A25B',
    swatches: {
      canvas: '#F2EBD9',
      surface: '#FAF5E9',
      ink: '#4A1619',
      accent: '#C9A25B',
    },
    accentPresets: [
      { id: 'emas-aesan', label: 'Emas Aesan', hex: '#C9A25B' },
      { id: 'marun-songket', label: 'Marun Songket', hex: '#5E1F22' },
      { id: 'perunggu-limas', label: 'Perunggu Limas', hex: '#8C6239' },
      { id: 'zamrud-musi', label: 'Zamrud Musi', hex: '#24473A' },
    ],
  },
] as const

export const SECTION_LABELS: Record<
  InvitationSectionId,
  { label: string; shortLabel: string; description: string }
> = {
  quote: {
    label: 'Ayat / Kutipan',
    shortLabel: 'Kutipan',
    description: 'Doa pembuka, ayat suci, atau pesan sambutan pengantin',
  },
  couple: {
    label: 'Profil Mempelai',
    shortLabel: 'Mempelai',
    description: 'Foto, nama lengkap, serta nama orang tua kedua mempelai',
  },
  countdown: {
    label: 'Hitung Mundur & Kalender',
    shortLabel: 'Hitung Mundur',
    description: 'Penghitung waktu menuju hari-H dan tombol simpan kalender (.ics)',
  },
  schedules: {
    label: 'Akad & Resepsi',
    shortLabel: 'Acara',
    description: 'Jadwal rangkaian acara, alamat venue, dress code, dan Google Maps',
  },
  video: {
    label: 'Video Pernikahan',
    shortLabel: 'Video',
    description: 'Tautan YouTube/Vimeo atau unggahan video prewedding langsung',
  },
  story: {
    label: 'Kisah Cinta',
    shortLabel: 'Kisah',
    description: 'Linimasa momen berharga dari awal pertemuan hingga lamaran',
  },
  gallery: {
    label: 'Galeri Foto',
    shortLabel: 'Galeri',
    description: 'Kumpulan potret prewedding sesuai kuota foto paket acara',
  },
  qr: {
    label: 'Kartu Akses QR Hari-H',
    shortLabel: 'QR Hari-H',
    description: 'Tiket QR personal NERO untuk registrasi cepat & unduh PNG',
  },
  album: {
    label: 'Album Acara',
    shortLabel: 'Album',
    description: 'Kartu ajakan berbagi foto resepsi ke Album Acara NERO',
  },
  gift: {
    label: 'Amplop Digital / E-Gift',
    shortLabel: 'Amplop',
    description: 'Nomor rekening dengan salin 1-ketuk, QRIS, dan alamat kirim kado',
  },
  wishes: {
    label: 'Ucapan & Doa',
    shortLabel: 'Ucapan',
    description: 'Buku tamu digital terhubung moderasi NERO & Balasan Pengantin',
  },
}

export const DEFAULT_SECTION_ORDER: readonly InvitationSectionId[] = [
  'quote',
  'couple',
  'countdown',
  'schedules',
  'video',
  'story',
  'gallery',
  'qr',
  'album',
  'gift',
  'wishes',
]

export const FONT_PAIRING_OPTIONS: readonly {
  id: InvitationFontPairing
  label: string
  hint: string
}[] = [
  { id: 'editorial-serif', label: 'Editorial Tajam', hint: 'Fraunces tajam + Plus Jakarta Sans' },
  { id: 'romantic-soft', label: 'Romantis Lembut', hint: 'Fraunces lembut organik + sans bersih' },
  { id: 'modern-sans', label: 'Modern Kontemporer', hint: 'Tipografi geometris bersih menyeluruh' },
]

export interface InvitationSectionToggle {
  id: InvitationSectionId
  visible: boolean
}

export interface InvitationCouplePerson {
  fullName: string
  shortName: string
  parentNote: string
  photoUrl: string
  instagram: string
}

export interface SpouseNameLike {
  fullName?: string | null
  name?: string | null
  shortName?: string | null
  nickName?: string | null
}

/**
 * Resolusi nama lengkap (dan gelar) mempelai untuk seksi Profil Mempelai.
 * Memprioritaskan `fullName`, lalu jatuh ke `name` / `shortName` / `nickName` bila kosong.
 */
export function resolveSpouseFullName(person: SpouseNameLike | null | undefined): string {
  if (!person) return ''
  return (
    person.fullName?.trim() ||
    person.name?.trim() ||
    person.shortName?.trim() ||
    person.nickName?.trim() ||
    ''
  )
}

/**
 * Resolusi nama panggilan mempelai untuk Sampul & Hero.
 * Memprioritaskan `shortName` / `nickName` / `name`, lalu kata pertama `fullName`.
 */
export function resolveSpouseNickName(person: SpouseNameLike | null | undefined): string {
  if (!person) return ''
  const direct =
    person.shortName?.trim() || person.nickName?.trim() || person.name?.trim() || ''
  if (direct) return direct
  const full = person.fullName?.trim() || ''
  if (!full) return ''
  return full.split(/\s+/)[0] ?? full
}

export interface InvitationScheduleItem {
  enabled: boolean
  title: string
  dateLabel: string
  timeLabel: string
  venueName: string
  address: string
  mapsUrl: string
}

export interface InvitationStoryItem {
  id: string
  year: string
  title: string
  narrative: string
  photoUrl: string
}

export interface InvitationGalleryPhoto {
  id: string
  url: string
  caption: string
}

export interface InvitationGiftAccount {
  id: string
  bankName: string
  accountNumber: string
  accountHolder: string
}

export interface InvitationCustom25dAssets {
  bgTextureUrl: string
  topArchUrl: string
  sideLeftUrl: string
  sideRightUrl: string
  bottomOrnamentUrl: string
  motionOverlayUrl: string
}

export interface InvitationStudioConfig {
  version: 2
  /** Foto latar khusus panggung kiri desktop/lanskap (opsional; fallback ke galeri / foto lanskap bawaan template). */
  desktopBackdropUrl: string
  style: {
    accentColor: string
    fontPairing: InvitationFontPairing
    coverScrim: InvitationCoverScrim
  }
  sections: InvitationSectionToggle[]
  cover: {
    eyebrow: string
    title: string
    subtitle: string
    dateLabel: string
    heroPhotoUrl: string
    openButtonLabel: string
  }
  quote: {
    text: string
    source: string
  }
  couple: {
    introNote: string
    bride: InvitationCouplePerson
    groom: InvitationCouplePerson
  }
  countdown: {
    heading: string
    targetIso: string
    calendarTitle: string
    calendarLocation: string
    calendarDescription: string
  }
  schedules: {
    showMap: boolean
    akad: InvitationScheduleItem
    resepsi: InvitationScheduleItem
    dressCode: string
  }
  video: {
    heading: string
    caption: string
    sourceType: 'embed' | 'upload'
    embedUrl: string
    uploadedUrl: string
    posterUrl: string
  }
  story: {
    heading: string
    items: InvitationStoryItem[]
  }
  gallery: {
    heading: string
    subtitle: string
    photos: InvitationGalleryPhoto[]
  }
  qr: {
    heading: string
    note: string
  }
  album: {
    heading: string
    note: string
    ctaLabel: string
  }
  gift: {
    heading: string
    intro: string
    accounts: InvitationGiftAccount[]
    qrisImageUrl: string
    qrisLabel: string
    shippingRecipient: string
    shippingAddress: string
  }
  wishes: {
    heading: string
    subtitle: string
  }
  music: {
    enabled: boolean
    title: string
    audioUrl: string
    autoplayOnOpen: boolean
  }
  customAssets: InvitationCustom25dAssets
}

export interface InvitationEntitlements {
  allowedTemplates: InvitationTemplateId[]
  maxInvitationPhotos: number
  maxAlbumPhotos: number
  videoMode: InvitationVideoMode
}

export const DEFAULT_INVITATION_ENTITLEMENTS: InvitationEntitlements = {
  allowedTemplates: ['ivory-editorial', 'keraton-noir-25d'],
  maxInvitationPhotos: 8,
  maxAlbumPhotos: 150,
  videoMode: 'embed',
}

export function isValidTemplateId(value: unknown): value is InvitationTemplateId {
  return (
    value === 'ivory-editorial' ||
    value === 'keraton-noir-25d' ||
    value === 'palembang-papercut'
  )
}

/**
 * Memetakan ID template mentah (termasuk rekaman legacy `'sage-botanika'` atau tak dikenal)
 * secara aman ke template aktif tanpa gagal render.
 */
export function resolveTemplateId(value: unknown): InvitationTemplateId {
  if (isValidTemplateId(value)) return value
  return 'ivory-editorial'
}

export function getTemplateMeta(id: InvitationTemplateId | string): InvitationTemplateMeta {
  const resolved = resolveTemplateId(id)
  return INVITATION_TEMPLATES.find((t) => t.id === resolved) ?? INVITATION_TEMPLATES[0]
}

export function isTemplateAllowed(
  templateId: InvitationTemplateId,
  allowedTemplates: readonly InvitationTemplateId[],
): boolean {
  return allowedTemplates.includes(templateId)
}

export function getEffectiveTemplateId(
  requested: unknown,
  allowedTemplates: readonly InvitationTemplateId[],
): InvitationTemplateId {
  if (isValidTemplateId(requested) && allowedTemplates.includes(requested)) {
    return requested
  }
  if (requested === 'sage-botanika' && allowedTemplates.includes('ivory-editorial')) {
    return 'ivory-editorial'
  }
  return allowedTemplates[0] ?? 'ivory-editorial'
}

/**
 * Resolusi foto latar panggung kiri desktop/lanskap (gaya Viding):
 * 1. `config.desktopBackdropUrl` eksplisit (bila diunggah di Studio)
 * 2. Daftar foto galeri pasangan (lintas-pudar halus tiap 8 detik bila > 1 foto)
 * 3. Untuk `palembang-papercut`, gunakan `config.cover.heroPhotoUrl` bila diunggah saat galeri kosong
 * 4. Foto lanskap bawaan template (`lanscape-1.jpg` untuk Ivory Editorial, `lanscape-3.jpg` untuk Keraton Royal & Palembang Royal Papercut)
 */
export function resolveDesktopBackdropUrls(
  config: Pick<InvitationStudioConfig, 'desktopBackdropUrl' | 'gallery'> & {
    cover?: Pick<InvitationStudioConfig['cover'], 'heroPhotoUrl'>
  },
  templateId: InvitationTemplateId | string,
): string[] {
  const explicit = sanitizeAssetUrl(config.desktopBackdropUrl)
  if (explicit) return [explicit]

  const galleryUrls: string[] = []
  const seen = new Set<string>()
  for (const photo of config.gallery.photos) {
    const safe = sanitizeAssetUrl(photo.url)
    if (safe && !seen.has(safe)) {
      seen.add(safe)
      galleryUrls.push(safe)
    }
  }
  if (galleryUrls.length > 0) return galleryUrls

  const resolved = resolveTemplateId(templateId)
  if (resolved === 'palembang-papercut') {
    const safeCoverHero = sanitizeAssetUrl(config.cover?.heroPhotoUrl)
    if (safeCoverHero) return [safeCoverHero]
  }

  return [TEMPLATE_SHOWCASE_MEDIA[resolved].desktopBackdrop]
}

/* ------------------------- Sanitasi URL & Embed Video ------------------------- */

export function sanitizeExternalHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    return parsed.toString()
  } catch {
    return null
  }
}

export function sanitizeAssetUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  // Izinkan path lokal aman untuk aset drop-in (mis. /templates/...)
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.includes('..')) {
    return trimmed
  }
  return sanitizeExternalHttpUrl(trimmed)
}

export interface ParsedGoogleMapsLocation {
  query: string
  embedUrl: string
  externalUrl: string
  source: 'coords' | 'query' | 'place' | 'fallback'
}

const RAW_COORDS_RE = /^@?\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)(?:\s*,\s*[\d.]+z?)?\s*$/i
const AT_COORDS_IN_URL_RE = /@(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/
const DATA_PIN_COORDS_RE = /!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/
const URI_SCHEME_PREFIX_RE = /^[a-z][a-z0-9+.-]*:/i

function isValidLatLng(latRaw: string, lngRaw: string): boolean {
  const lat = Number(latRaw)
  const lng = Number(lngRaw)
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
}

function encodeMapsQueryParam(query: string): string {
  // Pertahankan koma pada koordinat agar URL embed tetap ringkas & ramah dibaca
  return encodeURIComponent(query).replace(/%2C/gi, ',')
}

function buildEmbedAndExternal(
  query: string,
  source: ParsedGoogleMapsLocation['source'],
  preferredExternalUrl?: string | null,
): ParsedGoogleMapsLocation {
  const encoded = encodeMapsQueryParam(query)
  return {
    query,
    embedUrl: `https://maps.google.com/maps?q=${encoded}&z=15&output=embed`,
    externalUrl:
      preferredExternalUrl || `https://www.google.com/maps/search/?api=1&query=${encoded}`,
    source,
  }
}

function isGoogleMapsHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^www\./, '')
  if (host === 'maps.app.goo.gl' || host === 'goo.gl' || host === 'g.co') return true
  if (host === 'maps.google.com' || host === 'maps.google.co.id') return true
  return /^(?:maps\.)?google\.[a-z]{2,}(?:\.[a-z]{2,})?$/.test(host)
}

/**
 * Mengurai tautan Google Maps (`maps.google.com/?q=...`, `@lat,lng`, `/place/...`, shortlink),
 * koordinat mentah (`-2.9761, 104.7429`), atau teks alamat menjadi URL iframe zero-API-key yang aman
 * (`https://maps.google.com/maps?q=...&z=15&output=embed`) + tautan tombol "Buka di Google Maps".
 * Menolak skema berbahaya (`javascript:`, `data:`, `vbscript:`, `file:`) dan otomatis jatuh ke
 * `venueName + address` bila tersedia.
 */
export function parseGoogleMapsLocation(input: {
  mapsUrl?: string | null
  venueName?: string | null
  address?: string | null
}): ParsedGoogleMapsLocation | null {
  const rawMaps = input.mapsUrl?.trim() ?? ''
  const fallbackQuery = [input.venueName?.trim(), input.address?.trim()]
    .filter(Boolean)
    .join(', ')

  if (rawMaps) {
    // 1. Koordinat langsung (mis. `-2.9761, 104.7429` atau `@-6.2088,106.8456,17z`)
    const rawCoordsMatch = rawMaps.match(RAW_COORDS_RE)
    if (rawCoordsMatch && isValidLatLng(rawCoordsMatch[1], rawCoordsMatch[2])) {
      const coords = `${rawCoordsMatch[1]},${rawCoordsMatch[2]}`
      return buildEmbedAndExternal(coords, 'coords')
    }

    // 2. Cek apakah input berawalan skema URI (http/https valid vs skema berbahaya)
    if (URI_SCHEME_PREFIX_RE.test(rawMaps)) {
      const safeHttpUrl = sanitizeExternalHttpUrl(rawMaps)
      if (!safeHttpUrl) {
        // Skema tidak aman (javascript:, data:, file:, dll.) — abaikan dan jatuh ke venue+address
        return fallbackQuery ? buildEmbedAndExternal(fallbackQuery, 'fallback') : null
      }

      try {
        const parsed = new URL(safeHttpUrl)
        if (isGoogleMapsHost(parsed.hostname)) {
          // 2a. Parameter eksplisit `q=`, `query=`, `destination=`, `ll=`
          const paramQuery = (
            parsed.searchParams.get('q') ||
            parsed.searchParams.get('query') ||
            parsed.searchParams.get('destination') ||
            parsed.searchParams.get('ll') ||
            ''
          ).trim()
          if (paramQuery) {
            const coordParam = paramQuery.match(RAW_COORDS_RE)
            if (coordParam && isValidLatLng(coordParam[1], coordParam[2])) {
              return buildEmbedAndExternal(
                `${coordParam[1]},${coordParam[2]}`,
                'coords',
                safeHttpUrl,
              )
            }
            return buildEmbedAndExternal(paramQuery, 'query', safeHttpUrl)
          }

          // 2b. Koordinat pin presisi (`!3d<lat>!4d<lng>`) atau pusat tampilan (`@<lat>,<lng>`)
          const fullPathAndSearch = `${parsed.pathname}${parsed.search}${parsed.hash}`
          const pinMatch = fullPathAndSearch.match(DATA_PIN_COORDS_RE)
          if (pinMatch && isValidLatLng(pinMatch[1], pinMatch[2])) {
            return buildEmbedAndExternal(`${pinMatch[1]},${pinMatch[2]}`, 'coords', safeHttpUrl)
          }
          const atMatch = fullPathAndSearch.match(AT_COORDS_IN_URL_RE)
          if (atMatch && isValidLatLng(atMatch[1], atMatch[2])) {
            return buildEmbedAndExternal(`${atMatch[1]},${atMatch[2]}`, 'coords', safeHttpUrl)
          }

          // 2c. Jalur `/place/<Nama+Tempat>/...`
          const placeMatch = parsed.pathname.match(/\/place\/([^/]+)/i)
          if (placeMatch?.[1]) {
            let decodedPlace = placeMatch[1].replace(/\+/g, ' ')
            try {
              decodedPlace = decodeURIComponent(decodedPlace)
            } catch {
              // gunakan string asli bila percent-encoding tidak baku
            }
            const cleanPlace = decodedPlace.trim()
            if (cleanPlace) {
              return buildEmbedAndExternal(cleanPlace, 'place', safeHttpUrl)
            }
          }
        }

        // Shortlink (`maps.app.goo.gl/...`) atau tautan http(s) lain: pakai fallback venue+address untuk embed,
        // tetap pertahankan tautan asli untuk tombol "Buka di Google Maps"
        return fallbackQuery ? buildEmbedAndExternal(fallbackQuery, 'fallback', safeHttpUrl) : null
      } catch {
        return fallbackQuery ? buildEmbedAndExternal(fallbackQuery, 'fallback') : null
      }
    }

    // 3. Teks alamat / nama tempat bebas tanpa skema (mis. "Hotel Aryaduta Palembang")
    return buildEmbedAndExternal(rawMaps, 'query')
  }

  return fallbackQuery ? buildEmbedAndExternal(fallbackQuery, 'fallback') : null
}

export function buildGoogleMapsEmbedUrl(input: {
  mapsUrl?: string | null
  venueName?: string | null
  address?: string | null
}): string | null {
  return parseGoogleMapsLocation(input)?.embedUrl ?? null
}

export interface ParsedVideoEmbed {
  provider: 'youtube' | 'vimeo'
  videoId: string
  embedUrl: string
  thumbnailUrl: string | null
  canonicalWatchUrl: string
}

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/
const VIMEO_ID_RE = /^[0-9]{5,15}$/

/**
 * Mengurai dan menyaring tautan YouTube / Vimeo menjadi URL embed ramah privasi
 * (`www.youtube-nocookie.com` / `player.vimeo.com?dnt=1`).
 * Menolak protokol berbahaya (`javascript:`, `data:`) dan domain asing.
 */
export function parseVideoEmbedUrl(raw: string | null | undefined): ParsedVideoEmbed | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null

  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return null
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null

  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  const segments = url.pathname.split('/').filter(Boolean)

  // YouTube
  if (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'youtube-nocookie.com' ||
    host === 'youtu.be'
  ) {
    let id = ''
    if (host === 'youtu.be') {
      id = segments[0] ?? ''
    } else if (segments[0] === 'watch') {
      id = url.searchParams.get('v') ?? ''
    } else if (
      segments[0] === 'embed' ||
      segments[0] === 'shorts' ||
      segments[0] === 'live'
    ) {
      id = segments[1] ?? ''
    }

    if (!YOUTUBE_ID_RE.test(id)) return null
    return {
      provider: 'youtube',
      videoId: id,
      embedUrl: `https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1&autoplay=1`,
      thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      canonicalWatchUrl: `https://www.youtube.com/watch?v=${id}`,
    }
  }

  // Vimeo
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    let id = ''
    if (host === 'player.vimeo.com' && segments[0] === 'video') {
      id = segments[1] ?? ''
    } else if (segments[0] === 'channels' && segments[2]) {
      id = segments[2]
    } else {
      id = segments[0] ?? ''
    }

    if (!VIMEO_ID_RE.test(id)) return null
    return {
      provider: 'vimeo',
      videoId: id,
      embedUrl: `https://player.vimeo.com/video/${id}?dnt=1&autoplay=1&title=0&byline=0&portrait=0`,
      thumbnailUrl: null,
      canonicalWatchUrl: `https://vimeo.com/${id}`,
    }
  }

  return null
}

/* ----------------------------- Generator .ICS ----------------------------- */

function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n')
}

function formatIcsUtc(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${date.getUTCFullYear()}` +
    `${pad(date.getUTCMonth() + 1)}` +
    `${pad(date.getUTCDate())}T` +
    `${pad(date.getUTCHours())}` +
    `${pad(date.getUTCMinutes())}` +
    `${pad(date.getUTCSeconds())}Z`
  )
}

export function buildWeddingIcsContent(input: {
  title: string
  startIso: string
  durationHours?: number
  location?: string
  description?: string
}): string | null {
  const start = new Date(input.startIso)
  if (Number.isNaN(start.getTime())) return null
  const hours = Math.max(1, Math.min(12, input.durationHours ?? 3))
  const end = new Date(start.getTime() + hours * 60 * 60 * 1000)
  const now = new Date()
  const uid = `nero-${start.getTime()}@nero.id`

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//NERO//Digital Wedding Invitation//ID',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${formatIcsUtc(now)}`,
    `DTSTART:${formatIcsUtc(start)}`,
    `DTEND:${formatIcsUtc(end)}`,
    `SUMMARY:${escapeIcsText(input.title.trim() || 'Undangan Pernikahan')}`,
  ]

  if (input.location?.trim()) {
    lines.push(`LOCATION:${escapeIcsText(input.location.trim())}`)
  }
  if (input.description?.trim()) {
    lines.push(`DESCRIPTION:${escapeIcsText(input.description.trim())}`)
  }
  lines.push('END:VEVENT', 'END:VCALENDAR')
  return lines.join('\r\n')
}

export function downloadWeddingIcs(input: {
  title: string
  startIso: string
  durationHours?: number
  location?: string
  description?: string
}): boolean {
  const ics = buildWeddingIcsContent(input)
  if (!ics || typeof document === 'undefined') return false
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const slug = input.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${slug || 'undangan-pernikahan'}.ics`
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 3000)
  return true
}

/* --------------------- Hidrasi & Serialisasi Cerdas --------------------- */

function cleanStr(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v.trim() : fallback
}

function splitCoupleNames(raw: string): [string, string] {
  const cleaned = raw
    .replace(
      /^\s*(the\s+wedding\s+of|wedding\s+of|resepsi\s+pernikahan|resepsi|pernikahan|akad\s+nikah|walimatul\s+ursy)\s+/i,
      '',
    )
    .trim()
  const parts = cleaned.split(/\s*(?:&|\+|dan)\s*/i).map((s) => s.trim()).filter(Boolean)
  if (parts.length >= 2) return [parts[0], parts[1]]
  if (parts.length === 1) return [parts[0], 'Pasangan']
  return ['Adinda', 'Raka']
}

function parseLegacyBankLine(raw: string): InvitationGiftAccount | null {
  const clean = raw.trim()
  if (!clean) return null
  const numMatch = clean.match(/\b(\d[\d\s-]{5,24}\d)\b/)
  const accountNumber = numMatch ? numMatch[1].replace(/[^\d]/g, '') : ''
  const holderMatch = clean.match(/\b(?:a\.?\s*n\.?|a\/n)\s+(.+)$/i)
  const accountHolder = holderMatch ? holderMatch[1].trim() : ''
  const beforeNum = numMatch ? clean.slice(0, numMatch.index).replace(/[·|:-]+\s*$/, '').trim() : clean
  return {
    id: 'legacy-bank-1',
    bankName: beforeNum || 'Transfer Bank',
    accountNumber: accountNumber || clean,
    accountHolder,
  }
}

function deriveTargetIso(eventDate?: string | null): string {
  if (eventDate && /^\d{4}-\d{2}-\d{2}/.test(eventDate.trim())) {
    return `${eventDate.trim().slice(0, 10)}T09:00:00+07:00`
  }
  // Fallback elegan 45 hari ke depan untuk pratinjau studio bila tanggal acara belum diisi
  const future = new Date(Date.now() + 45 * 24 * 60 * 60 * 1000)
  const y = future.getFullYear()
  const m = String(future.getMonth() + 1).padStart(2, '0')
  const d = String(future.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}T09:00:00+07:00`
}

function normalizeSections(rawSections: unknown): InvitationSectionToggle[] {
  const validSet = new Set<InvitationSectionId>(DEFAULT_SECTION_ORDER)
  const seen = new Set<InvitationSectionId>()
  const out: InvitationSectionToggle[] = []

  if (Array.isArray(rawSections)) {
    for (const entry of rawSections) {
      if (!entry || typeof entry !== 'object') continue
      const obj = entry as Record<string, unknown>
      const id = obj.id as InvitationSectionId
      if (!validSet.has(id) || seen.has(id)) continue
      seen.add(id)
      out.push({ id, visible: obj.visible !== false })
    }
  }

  for (const id of DEFAULT_SECTION_ORDER) {
    if (!seen.has(id)) {
      out.push({ id, visible: true })
    }
  }
  return out
}

export interface HydrateInvitationContext {
  eventName?: string
  eventDate?: string | null
  welcomeBackdropUrls?: string[]
  templateId?: InvitationTemplateId | string
}

/**
 * Menghidrasi JSON mentah dari `events.invitation_config` (termasuk `{}` atau format v1)
 * menjadi `InvitationStudioConfig` yang utuh, siap dirender tanpa celah kosong.
 */
export function hydrateInvitationConfig(
  raw: unknown,
  ctx: HydrateInvitationContext = {},
): InvitationStudioConfig {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const templateMeta = getTemplateMeta(resolveTemplateId(ctx.templateId))

  const hasExplicitCoupleSource = Boolean(cleanStr(r.coupleNames) || cleanStr(ctx.eventName))
  const legacyCouple = cleanStr(r.coupleNames) || cleanStr(ctx.eventName) || 'Adinda & Raka'
  const [firstName, secondName] = splitCoupleNames(legacyCouple)

  const hydrateSpouse = (
    rawSpouse: Record<string, unknown>,
    fallbackShort: string,
    defaultShowcaseFull: string,
    defaultShowcaseParent: string,
  ): InvitationCouplePerson => {
    const rawShort =
      cleanStr(rawSpouse.shortName) || cleanStr(rawSpouse.nickName) || cleanStr(rawSpouse.name)
    const rawFull = cleanStr(rawSpouse.fullName)
    const shortName = rawShort || (rawFull ? rawFull.split(/\s+/)[0] || fallbackShort : fallbackShort)
    const fullName =
      rawFull ||
      rawShort ||
      (hasExplicitCoupleSource ? fallbackShort : defaultShowcaseFull)
    const parentNote =
      cleanStr(rawSpouse.parentNote) ||
      (hasExplicitCoupleSource ? 'Keluarga Bapak & Ibu' : defaultShowcaseParent)
    return {
      shortName,
      fullName,
      parentNote,
      photoUrl: cleanStr(rawSpouse.photoUrl),
      instagram: cleanStr(rawSpouse.instagram),
    }
  }
  const legacyDateLabel =
    cleanStr(r.eventDate) || (ctx.eventDate ? formatDate(ctx.eventDate) : 'Sabtu, 24 Mei 2026')
  const legacyTime = cleanStr(r.eventTime) || '11.00 – 14.00 WIB'
  const legacyVenue = cleanStr(r.venueName) || 'Grand Ballroom Hotel Mulia'
  const legacyAddress =
    cleanStr(r.venueAddress) || 'Jl. Asia Afrika No. 8, Senayan, Jakarta Pusat'
  const legacyMaps = cleanStr(r.mapsUrl)
  const legacyDressCode = cleanStr(r.dressCode)
  const legacyWelcomeNote = cleanStr(r.welcomeNote)
  const legacyGiftBank = cleanStr(r.giftBankInfo)
  const fallbackHero = ctx.welcomeBackdropUrls?.find((u) => Boolean(u?.trim())) ?? ''

  const rawStyle = (r.style && typeof r.style === 'object' ? r.style : {}) as Record<string, unknown>
  const rawCover = (r.cover && typeof r.cover === 'object' ? r.cover : {}) as Record<string, unknown>
  const rawQuote = (r.quote && typeof r.quote === 'object' ? r.quote : {}) as Record<string, unknown>
  const rawCouple = (r.couple && typeof r.couple === 'object' ? r.couple : {}) as Record<string, unknown>
  const rawBride = (rawCouple.bride && typeof rawCouple.bride === 'object'
    ? rawCouple.bride
    : {}) as Record<string, unknown>
  const rawGroom = (rawCouple.groom && typeof rawCouple.groom === 'object'
    ? rawCouple.groom
    : {}) as Record<string, unknown>
  const rawCountdown = (r.countdown && typeof r.countdown === 'object'
    ? r.countdown
    : {}) as Record<string, unknown>
  const rawSchedules = (r.schedules && typeof r.schedules === 'object'
    ? r.schedules
    : {}) as Record<string, unknown>
  const rawAkad = (rawSchedules.akad && typeof rawSchedules.akad === 'object'
    ? rawSchedules.akad
    : {}) as Record<string, unknown>
  const rawResepsi = (rawSchedules.resepsi && typeof rawSchedules.resepsi === 'object'
    ? rawSchedules.resepsi
    : {}) as Record<string, unknown>
  const rawVideo = (r.video && typeof r.video === 'object' ? r.video : {}) as Record<string, unknown>
  const rawStory = (r.story && typeof r.story === 'object' ? r.story : {}) as Record<string, unknown>
  const rawGallery = (r.gallery && typeof r.gallery === 'object'
    ? r.gallery
    : {}) as Record<string, unknown>
  const rawQr = (r.qr && typeof r.qr === 'object' ? r.qr : {}) as Record<string, unknown>
  const rawAlbum = (r.album && typeof r.album === 'object' ? r.album : {}) as Record<string, unknown>
  const rawGift = (r.gift && typeof r.gift === 'object' ? r.gift : {}) as Record<string, unknown>
  const rawWishes = (r.wishes && typeof r.wishes === 'object' ? r.wishes : {}) as Record<string, unknown>
  const rawMusic = (r.music && typeof r.music === 'object' ? r.music : {}) as Record<string, unknown>
  const rawAssets = (r.customAssets && typeof r.customAssets === 'object'
    ? r.customAssets
    : {}) as Record<string, unknown>

  const fontPairing: InvitationFontPairing =
    rawStyle.fontPairing === 'romantic-soft' || rawStyle.fontPairing === 'modern-sans'
      ? rawStyle.fontPairing
      : 'editorial-serif'

  const rawCoverScrim = rawStyle.coverScrim ?? rawStyle.coverMood
  const coverScrim: InvitationCoverScrim =
    rawCoverScrim === 'dramatic'
      ? 'dramatic'
      : rawCoverScrim === 'light' || rawCoverScrim === 'bright'
        ? 'light'
        : 'soft'

  const accentHex =
    typeof rawStyle.accentColor === 'string' && /^#[0-9a-f]{6}$/i.test(rawStyle.accentColor.trim())
      ? rawStyle.accentColor.trim()
      : templateMeta.defaultAccent

  // Story milestones
  const parsedStoryItems: InvitationStoryItem[] = Array.isArray(rawStory.items)
    ? rawStory.items
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .slice(0, 8)
        .map((item, idx) => ({
          id: cleanStr(item.id) || `story-${idx + 1}`,
          year: cleanStr(item.year),
          title: cleanStr(item.title),
          narrative: cleanStr(item.narrative),
          photoUrl: cleanStr(item.photoUrl),
        }))
    : [
        {
          id: 'story-1',
          year: '2022',
          title: 'Pertemuan Pertama',
          narrative:
            'Dari perkenalan singkat yang tak terduga, percakapan hangat tumbuh menjadi rasa saling percaya.',
          photoUrl: '',
        },
        {
          id: 'story-2',
          year: '2024',
          title: 'Melangkah Bersama',
          narrative:
            'Dua keluarga bertemu dalam suasana penuh kehangatan untuk merestui niat baik menuju pelaminan.',
          photoUrl: '',
        },
        {
          id: 'story-3',
          year: '2026',
          title: 'Menuju Hari Bahagia',
          narrative:
            'Dengan penuh rasa syukur, kami mengundang Bapak/Ibu/Saudara/i untuk menjadi saksi awal perjalanan baru kami.',
          photoUrl: '',
        },
      ]

  // Gallery photos
  const parsedGalleryPhotos: InvitationGalleryPhoto[] = Array.isArray(rawGallery.photos)
    ? rawGallery.photos
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => ({
          id: cleanStr(item.id) || `photo-${idx + 1}`,
          url: cleanStr(item.url),
          caption: cleanStr(item.caption),
        }))
        .filter((p) => Boolean(p.url))
    : []

  // Gift accounts
  const hasExplicitAccounts = Array.isArray(rawGift.accounts)
  const parsedAccounts: InvitationGiftAccount[] = hasExplicitAccounts
    ? (rawGift.accounts as unknown[])
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .slice(0, 6)
        .map((item, idx) => ({
          id: cleanStr(item.id) || `bank-${idx + 1}`,
          bankName: cleanStr(item.bankName),
          accountNumber: cleanStr(item.accountNumber),
          accountHolder: cleanStr(item.accountHolder),
        }))
        .filter((a) => Boolean(a.bankName || a.accountNumber))
    : (() => {
        const parsedLegacy = legacyGiftBank ? parseLegacyBankLine(legacyGiftBank) : null
        return parsedLegacy ? [parsedLegacy] : []
      })()

  const isLegacyOnly = r.version !== 2 && !Array.isArray(r.sections)
  const baseSections = normalizeSections(r.sections)

  // Jika undangan lama belum mengisi video / foto / rekening, sembunyikan bagian video
  // secara halus hanya jika tidak ada konten video, agar tidak tampil kosong melompong;
  // bagian lain punya default indah sehingga langsung siap tampil.
  const sections = isLegacyOnly
    ? baseSections.map((sec) => {
        if (sec.id === 'video') return { ...sec, visible: false }
        return sec
      })
    : baseSections

  const videoSourceType = rawVideo.sourceType === 'upload' ? 'upload' : 'embed'

  return {
    version: 2,
    desktopBackdropUrl: cleanStr(r.desktopBackdropUrl) || cleanStr(rawCover.desktopBackdropUrl),
    style: {
      accentColor: accentHex,
      fontPairing,
      coverScrim,
    },
    sections,
    cover: {
      eyebrow: cleanStr(rawCover.eyebrow) || 'The Wedding of',
      title: cleanStr(rawCover.title) || legacyCouple,
      subtitle:
        cleanStr(rawCover.subtitle) ||
        'Dengan memohon rahmat dan ridho Tuhan Yang Maha Esa, kami mengundang Anda menghadiri hari bahagia kami.',
      dateLabel: cleanStr(rawCover.dateLabel) || legacyDateLabel,
      heroPhotoUrl: cleanStr(rawCover.heroPhotoUrl) || fallbackHero,
      openButtonLabel: cleanStr(rawCover.openButtonLabel) || 'Buka Undangan',
    },
    quote: {
      text:
        cleanStr(rawQuote.text) ||
        legacyWelcomeNote ||
        'Dan di antara tanda-tanda kebesaran-Nya ialah Dia menciptakan pasangan-pasangan untukmu dari jenismu sendiri, agar kamu cenderung dan merasa tenteram kepadanya, dan Dia menjadikan di antaramu rasa kasih dan sayang.',
      source: cleanStr(rawQuote.source) || (legacyWelcomeNote ? legacyCouple : 'QS. Ar-Rum: 21'),
    },
    couple: {
      introNote:
        cleanStr(rawCouple.introNote) ||
        'Merupakan suatu kehormatan dan kebahagiaan bagi kami apabila Bapak/Ibu/Saudara/i berkenan hadir serta memberikan doa restu.',
      bride: hydrateSpouse(
        rawBride,
        firstName,
        'Adinda Putri Maharani, S.E.',
        'Putri pertama dari Bapak H. Hendra Wijaya & Ibu Hj. Siti Rahmawati',
      ),
      groom: hydrateSpouse(
        rawGroom,
        secondName,
        'Raka Pratama Wijaya, S.T.',
        'Putra kedua dari Bapak Drs. Ahmad Santoso & Ibu Ratna Dewi',
      ),
    },
    countdown: {
      heading: cleanStr(rawCountdown.heading) || 'Menuju Hari Bahagia',
      targetIso: cleanStr(rawCountdown.targetIso) || deriveTargetIso(ctx.eventDate),
      calendarTitle: cleanStr(rawCountdown.calendarTitle) || `Pernikahan ${legacyCouple}`,
      calendarLocation:
        cleanStr(rawCountdown.calendarLocation) ||
        [legacyVenue, legacyAddress].filter(Boolean).join(', '),
      calendarDescription:
        cleanStr(rawCountdown.calendarDescription) ||
        `Undangan Pernikahan ${legacyCouple}. Simpan Kartu QR Hari-H untuk registrasi cepat di lokasi.`,
    },
    schedules: {
      showMap: rawSchedules.showMap !== false,
      akad: {
        enabled: rawAkad.enabled !== false,
        title: cleanStr(rawAkad.title) || 'Akad Nikah',
        dateLabel: cleanStr(rawAkad.dateLabel) || legacyDateLabel,
        timeLabel: cleanStr(rawAkad.timeLabel) || '08.00 – 10.00 WIB',
        venueName: cleanStr(rawAkad.venueName) || legacyVenue,
        address: cleanStr(rawAkad.address) || legacyAddress,
        mapsUrl: cleanStr(rawAkad.mapsUrl) || legacyMaps,
      },
      resepsi: {
        enabled: rawResepsi.enabled !== false,
        title: cleanStr(rawResepsi.title) || 'Resepsi Pernikahan',
        dateLabel: cleanStr(rawResepsi.dateLabel) || legacyDateLabel,
        timeLabel: cleanStr(rawResepsi.timeLabel) || legacyTime,
        venueName: cleanStr(rawResepsi.venueName) || legacyVenue,
        address: cleanStr(rawResepsi.address) || legacyAddress,
        mapsUrl: cleanStr(rawResepsi.mapsUrl) || legacyMaps,
      },
      dressCode: cleanStr(rawSchedules.dressCode) || legacyDressCode,
    },
    video: {
      heading: cleanStr(rawVideo.heading) || 'Cuplikan Momen',
      caption:
        cleanStr(rawVideo.caption) ||
        'Sekilas kisah kebersamaan kami sebelum melangkah ke babak baru.',
      sourceType: videoSourceType,
      embedUrl: cleanStr(rawVideo.embedUrl),
      uploadedUrl: cleanStr(rawVideo.uploadedUrl),
      posterUrl: cleanStr(rawVideo.posterUrl),
    },
    story: {
      heading: cleanStr(rawStory.heading) || 'Kisah Cinta Kami',
      items: parsedStoryItems,
    },
    gallery: {
      heading: cleanStr(rawGallery.heading) || 'Galeri Potret',
      subtitle: cleanStr(rawGallery.subtitle) || 'Potret penuh kehangatan menjelang hari bahagia.',
      photos: parsedGalleryPhotos,
    },
    qr: {
      heading: cleanStr(rawQr.heading) || 'Kartu Akses QR Hari-H',
      note:
        cleanStr(rawQr.note) ||
        'Simpan kartu QR ini dan tunjukkan di meja registrasi untuk check-in tanpa antre.',
    },
    album: {
      heading: cleanStr(rawAlbum.heading) || 'Album Acara',
      note:
        cleanStr(rawAlbum.note) ||
        'Bagikan foto candid terbaik Anda sepanjang acara agar tersimpan bersama kenangan kami.',
      ctaLabel: cleanStr(rawAlbum.ctaLabel) || 'Buka Album Acara',
    },
    gift: {
      heading: cleanStr(rawGift.heading) || 'Tanda Kasih',
      intro:
        cleanStr(rawGift.intro) ||
        'Kehadiran dan doa restu Anda adalah hadiah terindah bagi kami. Apabila berkenan memberikan tanda kasih, dapat disalurkan melalui:',
      accounts: parsedAccounts,
      qrisImageUrl: cleanStr(rawGift.qrisImageUrl),
      qrisLabel: cleanStr(rawGift.qrisLabel) || 'Pindai QRIS',
      shippingRecipient: cleanStr(rawGift.shippingRecipient),
      shippingAddress: cleanStr(rawGift.shippingAddress),
    },
    wishes: {
      heading: cleanStr(rawWishes.heading) || 'Ucapan & Doa',
      subtitle:
        cleanStr(rawWishes.subtitle) ||
        'Kirimkan doa dan pesan hangat untuk kedua mempelai. Ucapan yang disetujui dapat tampil di layar acara.',
    },
    music: {
      enabled: rawMusic.enabled === true,
      title: cleanStr(rawMusic.title),
      audioUrl: cleanStr(rawMusic.audioUrl),
      autoplayOnOpen: rawMusic.autoplayOnOpen !== false,
    },
    customAssets: {
      bgTextureUrl: cleanStr(rawAssets.bgTextureUrl),
      topArchUrl: cleanStr(rawAssets.topArchUrl),
      sideLeftUrl: cleanStr(rawAssets.sideLeftUrl),
      sideRightUrl: cleanStr(rawAssets.sideRightUrl),
      bottomOrnamentUrl: cleanStr(rawAssets.bottomOrnamentUrl),
      motionOverlayUrl: cleanStr(rawAssets.motionOverlayUrl),
    },
  }
}

/**
 * Menyelaraskan konfigurasi v2 dengan kunci v1 lama agar Layar Sapa TV,
 * template WA, dan kode lama terus membaca `coupleNames`, `venueName`, dll.
 */
export function serializeInvitationConfig(cfg: InvitationStudioConfig): InvitationConfig {
  const primarySchedule = cfg.schedules.resepsi.enabled ? cfg.schedules.resepsi : cfg.schedules.akad
  const firstAccount = cfg.gift.accounts[0]
  const legacyGiftBankInfo = firstAccount
    ? [
        firstAccount.bankName,
        firstAccount.accountNumber,
        firstAccount.accountHolder ? `a.n. ${firstAccount.accountHolder}` : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : undefined

  return {
    // Kunci v1 (kompatibilitas penuh)
    coupleNames: cfg.cover.title.trim() || undefined,
    eventDate: cfg.cover.dateLabel.trim() || primarySchedule.dateLabel.trim() || undefined,
    eventTime: primarySchedule.timeLabel.trim() || undefined,
    venueName: primarySchedule.venueName.trim() || undefined,
    venueAddress: primarySchedule.address.trim() || undefined,
    mapsUrl: primarySchedule.mapsUrl.trim() || undefined,
    dressCode: cfg.schedules.dressCode.trim() || undefined,
    welcomeNote: cfg.quote.text.trim() || undefined,
    giftBankInfo: legacyGiftBankInfo,
    // Kunci v2 lengkap
    version: 2,
    desktopBackdropUrl: cfg.desktopBackdropUrl.trim() || undefined,
    style: cfg.style,
    sections: cfg.sections,
    cover: cfg.cover,
    quote: cfg.quote,
    couple: cfg.couple,
    countdown: cfg.countdown,
    schedules: cfg.schedules,
    video: cfg.video,
    story: cfg.story,
    gallery: cfg.gallery,
    qr: cfg.qr,
    album: cfg.album,
    gift: cfg.gift,
    wishes: cfg.wishes,
    music: cfg.music,
    customAssets: cfg.customAssets,
  }
}

/* --------------------- Validasi Hak Paket & Kuota Sisi Klien --------------------- */

export type InvitationValidationResult =
  | { ok: true }
  | { ok: false; code: 'TEMPLATE_LOCKED' | 'PHOTO_QUOTA_EXCEEDED' | 'VIDEO_LOCKED'; message: string }

export function validateInvitationAgainstEntitlements(params: {
  templateId: InvitationTemplateId
  config: InvitationStudioConfig
  entitlements: InvitationEntitlements
}): InvitationValidationResult {
  const { templateId, config, entitlements } = params

  if (!isTemplateAllowed(templateId, entitlements.allowedTemplates)) {
    const meta = getTemplateMeta(templateId)
    return {
      ok: false,
      code: 'TEMPLATE_LOCKED',
      message: `Template "${meta.name}" belum termasuk dalam paket aktif acara Anda. Anda tetap dapat melihat pratinjau langsung, atau tingkatkan paket untuk mempublikasikannya.`,
    }
  }

  const photoCount = config.gallery.photos.length
  if (photoCount > entitlements.maxInvitationPhotos) {
    return {
      ok: false,
      code: 'PHOTO_QUOTA_EXCEEDED',
      message: `Jumlah foto galeri (${photoCount} foto) melebihi batas paket acara (${entitlements.maxInvitationPhotos} foto). Hapus ${photoCount - entitlements.maxInvitationPhotos} foto terlebih dahulu.`,
    }
  }

  if (entitlements.videoMode === 'none') {
    const videoSection = config.sections.find((s) => s.id === 'video')
    const hasVideoContent = Boolean(config.video.embedUrl.trim() || config.video.uploadedUrl.trim())
    if (videoSection?.visible && hasVideoContent) {
      return {
        ok: false,
        code: 'VIDEO_LOCKED',
        message: 'Fitur video undangan sedang dinonaktifkan pada paket acara ini.',
      }
    }
  }

  if (
    entitlements.videoMode === 'embed' &&
    config.video.sourceType === 'upload' &&
    Boolean(config.video.uploadedUrl.trim())
  ) {
    return {
      ok: false,
      code: 'VIDEO_LOCKED',
      message: 'Unggah video langsung belum diaktifkan pada paket ini. Gunakan tautan YouTube/Vimeo.',
    }
  }

  return { ok: true }
}

/** Data pratinjau tamu realistis berbahasa Indonesia untuk Studio Editor. */
export const STUDIO_SAMPLE_GUEST = {
  id: 'preview-guest',
  title: 'Bpk/Ibu',
  name: 'Hendra Wijaya & Keluarga',
  peopleInvited: 2,
  inviteToken: 'NERO88VIP',
  rsvpStatus: 'attending' as const,
  rsvpPax: 2,
  rsvpNote: null,
  rsvpAt: null,
  tableName: 'VIP-01',
}

export const STUDIO_SAMPLE_WISHES = [
  {
    id: 'sample-wish-1',
    eventId: 'preview',
    guestId: null,
    authorName: 'dr. Kartika Sari & Keluarga',
    message:
      'Selamat menempuh hidup baru! Semoga menjadi keluarga yang sakinah, mawaddah, warahmah, dan selalu dilimpahi kebahagiaan.',
    moderationStatus: 'approved' as const,
    createdAt: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
    moderatedAt: new Date(Date.now() - 40 * 60 * 1000).toISOString(),
    coupleReply: 'Terima kasih banyak Dokter Kartika & keluarga, ditunggu kehadirannya di hari bahagia kami!',
    coupleRepliedAt: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
  },
  {
    id: 'sample-wish-2',
    eventId: 'preview',
    guestId: null,
    authorName: 'Dimas Pratama',
    message: 'Lancar sampai hari-H! Bahagia selalu untuk kalian berdua.',
    moderationStatus: 'approved' as const,
    createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
    moderatedAt: new Date(Date.now() - 2.5 * 60 * 60 * 1000).toISOString(),
    coupleReply: null,
    coupleRepliedAt: null,
  },
]
