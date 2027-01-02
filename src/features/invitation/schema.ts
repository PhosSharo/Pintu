/**
 * Skema Undangan Digital NERO (v2) — kompatibel mundur 100% dengan `invitation_config` lama.
 *
 * Mencakup:
 * - Katalog tema terkurasi dengan harga per tema & penanda estetika (Editorial, Obsidian Sinematik, Adat Palembang 2.5D)
 * - Fallback aman untuk ID template legacy (`sage-botanika` -> `ivory-editorial`)
 * - Hidrasi & sinkronisasi cerdas dengan data acara (`events.name`, `events.date`) tanpa menimpa override manual
 * - Validasi hak akses tema, resolusi katalog/permintaan pembelian, tautan konfirmasi WhatsApp, kuota foto, & mode video
 * - Resolusi latar desktop/lanskap (`desktopBackdropUrl` -> galeri pasangan -> lanskap bawaan template)
 * - Sanitasi tautan YouTube/Vimeo ramah privasi (`youtube-nocookie.com` & `player.vimeo.com?dnt=1`)
 * - Generator berkas kalender `.ics` (RFC 5545) untuk tombol "Simpan ke Kalender"
 */
import { formatDate, formatTableBadgeLabel } from '../../lib/format'
import { normalizeGuestSessionScope, type GuestSessionScope } from '../../lib/guestSession'
import type { InvitationConfig, InvitationVideoMode } from '../../data/types'
import {
  canAccessThemeTier,
  countInvitationAssets,
  THEME_TIER_LABELS,
  type EventEntitlements,
  type ThemeTier,
} from '../../lib/entitlements'
import {
  resolveWaShareThumbnail,
  toAbsoluteHttpsUrl,
  type WaShareThumbnailResult,
  type WaShareThumbnailSource,
} from '../../lib/waShareThumbnail'

export { canAccessThemeTier, countInvitationAssets, THEME_TIER_LABELS }
export type { ThemeTier }

export { resolveWaShareThumbnail, toAbsoluteHttpsUrl }
export type { WaShareThumbnailResult, WaShareThumbnailSource }

export { formatTableBadgeLabel }

export type InvitationTemplateId =
  | 'ivory-editorial'
  | 'keraton-noir-25d'
  | 'palembang-papercut'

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

/** Jenis media panggung sampul / hero: foto diam atau video latar sinematik (tanpa suara). */
export type InvitationHeroMediaType = 'photo' | 'video'

/** Gaya layar loading editorial sebelum sampul undangan tampil. */
export type InvitationPreloaderStyle = 'monogram' | 'photo' | 'minimal' | 'off'

export interface InvitationPreloaderConfig {
  style: InvitationPreloaderStyle
  label?: string
  photoUrl?: string | null
}

export interface ResolvedInvitationPreloaderConfig {
  style: InvitationPreloaderStyle
  label: string
  photoUrl: string | null
}

export const DEFAULT_PRELOADER_STYLE: InvitationPreloaderStyle = 'monogram'
export const DEFAULT_PRELOADER_LABEL = 'wedding invitation'

export const PRELOADER_STYLE_OPTIONS: readonly {
  id: InvitationPreloaderStyle
  label: string
  hint: string
}[] = [
  { id: 'monogram', label: 'Monogram', hint: 'Inisial serif & progres' },
  { id: 'photo', label: 'Foto & Tanggal', hint: 'Kartu potret & tanggal' },
  { id: 'minimal', label: 'Minimal', hint: 'Tipografi nama bersih' },
  { id: 'off', label: 'Nonaktif', hint: 'Langsung ke sampul' },
]

export function isValidPreloaderStyle(value: unknown): value is InvitationPreloaderStyle {
  return value === 'monogram' || value === 'photo' || value === 'minimal' || value === 'off'
}

export function resolvePreloaderConfig(raw: unknown): ResolvedInvitationPreloaderConfig {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null
  const style: InvitationPreloaderStyle =
    obj && isValidPreloaderStyle(obj.style) ? obj.style : DEFAULT_PRELOADER_STYLE
  const rawLabel = obj && typeof obj.label === 'string' ? obj.label.trim() : ''
  const label = rawLabel || DEFAULT_PRELOADER_LABEL
  const rawPhoto = obj && typeof obj.photoUrl === 'string' ? sanitizeAssetUrl(obj.photoUrl) : null
  return {
    style,
    label,
    photoUrl: rawPhoto,
  }
}

/** Lingkup jadwal untuk fitur Split Invitation (`all` | `akad` | `resepsi`). */
export type SplitInvitationSessionScope = GuestSessionScope

export const STUDIO_SESSION_PREVIEW_OPTIONS: readonly {
  value: GuestSessionScope
  label: string
}[] = [
  { value: 'all', label: 'Semua Sesi' },
  { value: 'akad', label: 'Hanya Akad' },
  { value: 'resepsi', label: 'Hanya Resepsi' },
]

/** Mengembalikan `true` jika acara mengaktifkan lebih dari satu sesi (Akad & Resepsi). */
export function hasMultipleActiveSessions(
  config: Pick<InvitationStudioConfig, 'schedules'>,
): boolean {
  return Boolean(config.schedules.akad.enabled && config.schedules.resepsi.enabled)
}

export interface InvitationVariantConfig {
  id: string
  label: string
  sessionScope: SplitInvitationSessionScope
  eyebrowOverride?: string
  subtitleOverride?: string
  hiddenSections?: InvitationSectionId[]
  sampleTableName?: string | null
  sampleGuestName?: string
}

export interface ResolvedInvitationVariant {
  id: string
  label: string
  description: string
  sessionScope: SplitInvitationSessionScope
  isDefault: boolean
  eyebrowOverride?: string
  subtitleOverride?: string
  hiddenSections: InvitationSectionId[]
  sampleTableName: string | null
  sampleGuestName?: string
}

export const DEFAULT_INVITATION_VARIANT_ID = 'all'

export interface AccentPreset {
  id: string
  label: string
  hex: string
}

export interface InvitationTemplateMeta {
  id: InvitationTemplateId
  name: string
  /** Tier paket minimum yang membuka tema ini (`standard < signature < exclusive`). */
  tier: ThemeTier
  craftTag: string
  craftTags: readonly string[]
  tagline: string
  description: string
  defaultPriceIdr: number
  defaultIncluded: boolean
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

/**
 * Konfigurasi tier tema terpusat — ubah penugasan tier cukup di satu tempat ini.
 * Hierarki akses: `exclusive >= signature >= standard`.
 */
export const TEMPLATE_TIERS: Readonly<Record<InvitationTemplateId, ThemeTier>> = {
  'ivory-editorial': 'standard',
  'keraton-noir-25d': 'signature',
  'palembang-papercut': 'exclusive',
}

export function getTemplateTier(id: InvitationTemplateId | string): ThemeTier {
  const resolved = resolveTemplateId(id)
  return TEMPLATE_TIERS[resolved]
}

export function canAccessTemplateByTier(
  allowedTier: ThemeTier,
  templateId: InvitationTemplateId | string,
): boolean {
  return canAccessThemeTier(allowedTier, getTemplateTier(templateId))
}

export function getAllowedTemplatesForTier(allowedTier: ThemeTier): InvitationTemplateId[] {
  return ALL_TEMPLATE_IDS.filter((id) => canAccessThemeTier(allowedTier, TEMPLATE_TIERS[id]))
}

export const DEFAULT_INCLUDED_TEMPLATE_IDS: readonly InvitationTemplateId[] = [
  'ivory-editorial',
  'keraton-noir-25d',
]

export const ALL_TEMPLATE_IDS: readonly InvitationTemplateId[] = [
  'ivory-editorial',
  'keraton-noir-25d',
  'palembang-papercut',
]

export interface InvitationTemplateCatalogEntry {
  templateId: InvitationTemplateId
  priceIdr: number
  isDefaultIncluded: boolean
  updatedAt?: string
}

export type InvitationTemplateRequestStatus = 'pending' | 'approved' | 'rejected'

export interface InvitationTemplateRequest {
  id: string
  tenantId: string
  eventId: string
  templateId: InvitationTemplateId
  requestedPriceIdr: number
  requesterRole: 'admin' | 'couple'
  requesterNote: string | null
  status: InvitationTemplateRequestStatus
  reviewedAt: string | null
  createdAt: string
}

export const DEFAULT_TEMPLATE_CATALOG: Record<
  InvitationTemplateId,
  InvitationTemplateCatalogEntry
> = {
  'ivory-editorial': {
    templateId: 'ivory-editorial',
    priceIdr: 0,
    isDefaultIncluded: true,
  },
  'keraton-noir-25d': {
    templateId: 'keraton-noir-25d',
    priceIdr: 0,
    isDefaultIncluded: true,
  },
  'palembang-papercut': {
    templateId: 'palembang-papercut',
    priceIdr: 250000,
    isDefaultIncluded: false,
  },
}

/** Format nominal harga Rupiah yang konsisten di seluruh lingkungan (mis. `250000` -> `Rp 250.000`). */
export function formatIdrPrice(priceIdr: number): string {
  const safe = Number.isFinite(priceIdr) ? Math.max(0, Math.round(priceIdr)) : 0
  if (safe === 0) return 'Termasuk'
  const grouped = String(safe).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `Rp ${grouped}`
}

export function normalizeWhatsappNumber(raw: string | null | undefined): string {
  if (!raw) return ''
  let digits = raw.replace(/\D+/g, '')
  if (!digits) return ''
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`
  }
  if (digits.length < 9 || digits.length > 16) return ''
  return digits
}

export function buildTemplatePurchaseWaUrl(params: {
  whatsappNumber?: string | null
  eventName: string
  templateName: string
  priceIdr: number
  note?: string | null
}): string | null {
  const digits = normalizeWhatsappNumber(params.whatsappNumber)
  if (!digits) return null

  const priceText = params.priceIdr > 0 ? formatIdrPrice(params.priceIdr) : 'Termasuk'
  const lines = [
    'Halo Tim NERO, saya ingin mengonfirmasi pembelian tema undangan digital:',
    `• Acara: ${params.eventName.trim() || 'Acara NERO'}`,
    `• Tema: ${params.templateName.trim()}`,
    `• Harga: ${priceText}`,
  ]
  const cleanNote = params.note?.trim()
  if (cleanNote) {
    lines.push(`• Catatan: ${cleanNote}`)
  }
  lines.push('', 'Mohon bantuannya untuk aktivasi tema ini. Terima kasih!')

  return `https://wa.me/${digits}?text=${encodeURIComponent(lines.join('\n'))}`
}

export type TemplateAccessStatus = 'included' | 'owned' | 'pending' | 'locked'

export interface ResolvedTemplateAccess {
  status: TemplateAccessStatus
  unlocked: boolean
  priceIdr: number
  formattedPrice: string
  isDefaultIncluded: boolean
  latestRequest: InvitationTemplateRequest | null
}

/**
 * Menyelesaikan status akses tema untuk satu acara:
 * - `'included'` : terbuka & termasuk bawaan (`priceIdr === 0` dan `isDefaultIncluded`)
 * - `'owned'`    : terbuka lewat pembelian/pemberian akses pada acara atau instansi
 * - `'pending'`  : terkunci namun sudah ada pengajuan pembelian yang menunggu persetujuan
 * - `'locked'`   : terkunci berbayar dan siap diajukan pembelian
 */
export function resolveTemplateAccess(params: {
  templateId: InvitationTemplateId
  allowedTemplates: readonly InvitationTemplateId[]
  catalog?: Partial<Record<InvitationTemplateId, InvitationTemplateCatalogEntry>> | null
  requests?: readonly InvitationTemplateRequest[] | null
}): ResolvedTemplateAccess {
  const entry = params.catalog?.[params.templateId] ?? DEFAULT_TEMPLATE_CATALOG[params.templateId]
  const priceIdr = Math.max(0, Math.round(entry.priceIdr))
  const isDefaultIncluded = Boolean(entry.isDefaultIncluded)
  const unlocked = isTemplateAllowed(params.templateId, params.allowedTemplates)

  let latestRequest: InvitationTemplateRequest | null = null
  if (params.requests && params.requests.length > 0) {
    for (const req of params.requests) {
      if (req.templateId !== params.templateId) continue
      if (!latestRequest || req.createdAt > latestRequest.createdAt) {
        latestRequest = req
      }
    }
  }

  let status: TemplateAccessStatus
  if (unlocked) {
    status = isDefaultIncluded && priceIdr === 0 ? 'included' : 'owned'
  } else if (latestRequest?.status === 'pending') {
    status = 'pending'
  } else {
    status = 'locked'
  }

  return {
    status,
    unlocked,
    priceIdr,
    formattedPrice: priceIdr > 0 ? formatIdrPrice(priceIdr) : 'Termasuk',
    isDefaultIncluded,
    latestRequest,
  }
}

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
    thumbnail: '/placeholder-bride-photo/potrait-2.webp',
    hero: '/placeholder-bride-photo/potrait-2.webp',
    secondary: '/placeholder-bride-photo/lanscape-1.webp',
    desktopBackdrop: '/placeholder-bride-photo/lanscape-1.webp',
    bride: '/placeholder-bride-photo/potrait-2.webp',
    groom: '/placeholder-bride-photo/lanscape-1.webp',
    storyPhotos: [
      '/placeholder-bride-photo/lanscape-1.webp',
      '/placeholder-bride-photo/potrait-2.webp',
      '/placeholder-bride-photo/lanscape-2.webp',
    ],
    gallery: [
      {
        id: 'showcase-iv-1',
        url: '/placeholder-bride-photo/potrait-2.webp',
        caption: 'Langkah tenang di teras bersejarah',
        aspect: 'portrait',
      },
      {
        id: 'showcase-iv-2',
        url: '/placeholder-bride-photo/lanscape-1.webp',
        caption: 'Hembusan angin pantai dalam monokrom',
        aspect: 'landscape',
      },
      {
        id: 'showcase-iv-3',
        url: '/placeholder-bride-photo/lanscape-2.webp',
        caption: 'Sorak bahagia bersama sahabat tercinta',
        aspect: 'landscape',
      },
      {
        id: 'showcase-iv-4',
        url: '/placeholder-bride-photo/potrait-1.webp',
        caption: 'Cahaya senja yang abadi',
        aspect: 'portrait',
      },
    ],
  },
  'keraton-noir-25d': {
    thumbnail: '/placeholder-bride-photo/potrait-4.webp',
    hero: '/placeholder-bride-photo/potrait-4.webp',
    secondary: '/placeholder-bride-photo/lanscape-3.webp',
    desktopBackdrop: '/placeholder-bride-photo/lanscape-3.webp',
    bride: '/placeholder-bride-photo/potrait-4.webp',
    groom: '/placeholder-bride-photo/lanscape-3.webp',
    storyPhotos: [
      '/placeholder-bride-photo/potrait-4.webp',
      '/placeholder-bride-photo/lanscape-3.webp',
      '/placeholder-bride-photo/potrait-2.webp',
    ],
    gallery: [
      {
        id: 'showcase-kr-1',
        url: '/placeholder-bride-photo/potrait-4.webp',
        caption: 'Dalam teduhnya malam tropis',
        aspect: 'portrait',
      },
      {
        id: 'showcase-kr-2',
        url: '/placeholder-bride-photo/lanscape-3.webp',
        caption: 'Dansa pertama di bawah kilau keemasan',
        aspect: 'landscape',
      },
      {
        id: 'showcase-kr-3',
        url: '/placeholder-bride-photo/potrait-2.webp',
        caption: 'Keanggunan klasik yang abadi',
        aspect: 'portrait',
      },
      {
        id: 'showcase-kr-4',
        url: '/placeholder-bride-photo/lanscape-1.webp',
        caption: 'Monokrom penuh makna',
        aspect: 'landscape',
      },
    ],
  },
  'palembang-papercut': {
    thumbnail: '/placeholder-bride-photo/potrait-4.webp',
    hero: '/placeholder-bride-photo/potrait-4.webp',
    secondary: '/placeholder-bride-photo/lanscape-3.webp',
    desktopBackdrop: '/placeholder-bride-photo/lanscape-3.webp',
    bride: '/placeholder-bride-photo/potrait-2.webp',
    groom: '/placeholder-bride-photo/potrait-1.webp',
    storyPhotos: [
      '/placeholder-bride-photo/potrait-1.webp',
      '/placeholder-bride-photo/lanscape-3.webp',
      '/placeholder-bride-photo/potrait-2.webp',
    ],
    gallery: [
      {
        id: 'showcase-plg-1',
        url: '/placeholder-bride-photo/potrait-4.webp',
        caption: 'Langkah anggun berbalut kehangatan adat',
        aspect: 'portrait',
      },
      {
        id: 'showcase-plg-2',
        url: '/placeholder-bride-photo/lanscape-3.webp',
        caption: 'Cahaya keemasan di malam resepsi',
        aspect: 'landscape',
      },
      {
        id: 'showcase-plg-3',
        url: '/placeholder-bride-photo/potrait-1.webp',
        caption: 'Janji suci dalam teduhnya doa keluarga',
        aspect: 'portrait',
      },
      {
        id: 'showcase-plg-4',
        url: '/placeholder-bride-photo/potrait-2.webp',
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
    tier: TEMPLATE_TIERS['ivory-editorial'],
    craftTag: 'Editorial',
    craftTags: ['Editorial', 'Tipografi Tajam'],
    tagline: 'Editorial majalah Vogue & Kinfolk yang abadi',
    description:
      'Fotografi editorial penuh layar dengan tipografi Bodoni Moda tajam, tata letak asimetris berkelas, dan kartu QR bergaya tiket pameran.',
    defaultPriceIdr: 0,
    defaultIncluded: true,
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
    tier: TEMPLATE_TIERS['keraton-noir-25d'],
    craftTag: 'Obsidian Sinematik',
    craftTags: ['Obsidian Sinematik', 'Tirai 2.5D'],
    tagline: 'Panggung obsidian mewah, tirai teater & kilau emas',
    description:
      'Pembukaan fotografi full-bleed sinematik dengan tirai teater 2-panel, paralaks kedalaman 2.5D, partikel emas melayang, dan VIP Gold Boarding Pass QR.',
    defaultPriceIdr: 0,
    defaultIncluded: true,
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
    tier: TEMPLATE_TIERS['palembang-papercut'],
    craftTag: 'Adat Palembang 2.5D',
    craftTags: ['Adat Palembang 2.5D', 'Rumah Limas & Songket'],
    tagline: 'Fotografi mempelai berbingkai papercut 2.5D — Rumah Limas, Aesan Gede & songket emas',
    description:
      'Panggung 2.5D adat Palembang berlapis — fotografi mempelai berbingkai lengkung Aesan Gede, Rumah Limas, karusel 3D & VIP QR Pass songket emas.',
    defaultPriceIdr: 250000,
    defaultIncluded: false,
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

export interface OrderedCoupleSpouse {
  role: 'bride' | 'groom'
  defaultRoleLabel: string
  person: InvitationCouplePerson
}

/**
 * Mengembalikan urutan tampilan kedua mempelai berdasarkan `couple.brideFirst`:
 * - `true`  -> `[Mempelai Wanita, Mempelai Pria]`
 * - `false` -> `[Mempelai Pria, Mempelai Wanita]` (bawaan)
 */
export function getOrderedCouple(
  couple: Pick<InvitationStudioConfig['couple'], 'bride' | 'groom' | 'brideFirst'>,
): [OrderedCoupleSpouse, OrderedCoupleSpouse] {
  const brideEntry: OrderedCoupleSpouse = {
    role: 'bride',
    defaultRoleLabel: 'Mempelai Wanita',
    person: couple.bride,
  }
  const groomEntry: OrderedCoupleSpouse = {
    role: 'groom',
    defaultRoleLabel: 'Mempelai Pria',
    person: couple.groom,
  }
  return couple.brideFirst === true ? [brideEntry, groomEntry] : [groomEntry, brideEntry]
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

/**
 * Rekening contoh bawaan agar seksi Tanda Kasih langsung tampil utuh sejak awal
 * (jelas terlihat sebagai data contoh sehingga pengantin mudah menggantinya).
 */
export const DEFAULT_DUMMY_GIFT_ACCOUNTS: readonly InvitationGiftAccount[] = [
  {
    id: 'demo-bank-1',
    bankName: 'Bank BCA (Contoh)',
    accountNumber: '1111111111',
    accountHolder: 'Contoh Mempelai 1',
  },
  {
    id: 'demo-bank-2',
    bankName: 'Bank Mandiri (Contoh)',
    accountNumber: '2222222222',
    accountHolder: 'Contoh Mempelai 2',
  },
]

export function isDummyGiftAccount(acc: Pick<InvitationGiftAccount, 'id' | 'accountNumber'>): boolean {
  const digits = acc.accountNumber.replace(/\D+/g, '')
  return (
    acc.id.startsWith('demo-bank-') ||
    digits === '1111111111' ||
    digits === '2222222222' ||
    digits === '11111' ||
    digits === '22222'
  )
}

export interface InvitationCustom25dAssets {
  bgTextureUrl: string
  topArchUrl: string
  sideLeftUrl: string
  sideRightUrl: string
  bottomOrnamentUrl: string
  motionOverlayUrl: string
}

export interface InvitationEventSyncMeta {
  /** Tanggal acara (`YYYY-MM-DD`) terakhir yang disinkronkan dari `events.date`. */
  syncedEventDate: string | null
  /** Nama acara terakhir yang disinkronkan dari `events.name`. */
  syncedEventName: string | null
  /** true jika pengguna mengetik sendiri teks tanggal sampul. */
  customCoverDate: boolean
  /** true jika pengguna mengetik sendiri target hitung mundur. */
  customCountdownTarget: boolean
  /** true jika pengguna mengetik sendiri tanggal sesi Akad. */
  customAkadDate: boolean
  /** true jika pengguna mengetik sendiri tanggal sesi Resepsi. */
  customResepsiDate: boolean
  /** true jika pengguna mengetik sendiri judul utama / nama mempelai di sampul. */
  customCoverTitle: boolean
}

export interface InvitationStudioConfig {
  version: 2
  /** Foto latar khusus panggung kiri desktop/lanskap (opsional; fallback ke galeri / foto lanskap bawaan template). */
  desktopBackdropUrl: string
  /** Thumbnail kustom pratinjau tautan WhatsApp (kosong = pakai sampul potret undangan). */
  waShareThumbnailUrl: string
  /** Ukuran perkiraan (byte) thumbnail kustom hasil kompresi. */
  waShareThumbnailBytes?: number
  /** Status sinkronisasi langsung dengan `events.name` & `events.date` (Single Source of Truth). */
  sync: InvitationEventSyncMeta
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
    /** Mode media panggung sampul / hero: foto diam (bawaan) atau video latar sinematik. */
    heroMediaType: InvitationHeroMediaType
    /** URL video latar langsung (.mp4 / .webm) untuk memutar di belakang nama mempelai. */
    heroVideoUrl: string
    /** Putar video latar yang sama pada panggung kiri desktop / lanskap. */
    useVideoOnDesktopStage: boolean
    openButtonLabel: string
  }
  quote: {
    text: string
    source: string
  }
  couple: {
    introNote: string
    /** Jika true, mempelai wanita ditampilkan duluan sebelum mempelai pria. Default false. */
    brideFirst?: boolean
    /** Tampilkan foto profil kedua mempelai di undangan. Default true. */
    showPhotos?: boolean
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
  /** Layar loading editorial pembuka (selalu tersedia di semua tier undangan). */
  preloader?: InvitationPreloaderConfig
  /** Varian opsional untuk Split Invitation (mis. Akad, Resepsi, VIP). */
  variants?: InvitationVariantConfig[]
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

const HERO_VIDEO_EXT_RE = /\.(?:mp4|webm)(?:$|[?#])/i

/**
 * Sanitasi URL video latar langsung untuk `<video>` ambient:
 * hanya menerima `https://` (atau path lokal aman `/templates/...`) yang berakhiran
 * `.mp4` / `.webm`, sekaligus menolak skema berbahaya seperti `javascript:` / `data:`.
 * Tautan YouTube/Vimeo (bukan berkas video langsung) dikembalikan `null` secara sengaja.
 */
export function sanitizeHeroVideoUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  // Tolak skema berbahaya maupun jalur protokol-relatif (`//evil.example/...`) sebelum uji lokal.
  if (/^(javascript|data|vbscript|blob|file):/i.test(trimmed)) return null
  if (trimmed.startsWith('//')) return null
  if (trimmed.startsWith('/') && !trimmed.includes('..')) {
    return HERO_VIDEO_EXT_RE.test(trimmed) ? trimmed : null
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:') return null
  if (parsed.username || parsed.password) return null
  if (!HERO_VIDEO_EXT_RE.test(parsed.pathname)) return null
  return parsed.toString()
}

/**
 * Deteksi tautan halaman video (YouTube/Vimeo) yang salah tempel di kolom Video Latar,
 * agar Studio bisa memberi saran yang jelas untuk memakai bagian `Video Film`.
 */
export function isEmbedPageVideoLink(raw: string | null | undefined): boolean {
  if (!raw) return false
  return parseVideoEmbedUrl(raw) !== null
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

const COUPLE_CEREMONY_PREFIX_RE =
  /^\s*(the\s+wedding\s+of|wedding\s+of|undangan\s+pernikahan|resepsi\s+pernikahan|resepsi|pernikahan|akad\s+nikah|walimatul\s+ursy|ngunduh\s+mantu)\s+/i

const COUPLE_HONORIFIC_WORDS = new Set([
  'bpk',
  'bapak',
  'ibu',
  'sdr',
  'sdri',
  'saudara',
  'h',
  'hj',
  'dr',
  'drg',
  'drs',
  'dra',
  'ir',
  'prof',
  'kh',
  'tn',
  'ny',
  'nn',
  'r',
  'rr',
  'tb',
])

function extractNameInitial(rawName: string | null | undefined): string {
  if (!rawName) return ''
  const words = rawName
    .replace(/[^\p{L}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
  if (words.length === 0) return ''
  const meaningful = words.filter((w) => !COUPLE_HONORIFIC_WORDS.has(w.toLowerCase()))
  const chosen = (meaningful[0] ?? words[0] ?? '').trim()
  return chosen ? chosen.charAt(0).toUpperCase() : ''
}

function splitCoupleNames(raw: string): [string, string] {
  const cleaned = raw.replace(COUPLE_CEREMONY_PREFIX_RE, '').trim()
  const parts = cleaned.split(/\s*(?:&|\+|dan)\s*/i).map((s) => s.trim()).filter(Boolean)
  if (parts.length >= 2) return [parts[0], parts[1]]
  if (parts.length === 1) return [parts[0], 'Pasangan']
  return ['Adinda', 'Raka']
}

export interface CoupleInitialsInput {
  coverTitle?: string | null
  bride?: SpouseNameLike | null
  groom?: SpouseNameLike | null
  brideFirst?: boolean
}

/**
 * Menurunkan inisial monogram editorial dari nama pasangan (mis. `"Adinda & Raka"` -> `"A & R"`).
 * Membersihkan awalan acara (`The Wedding of`, `Resepsi`, dll.) serta gelar (`dr.`, `H.`, `Hj.`)
 * dan jatuh aman ke nama panggilan mempelai atau fallback bersih bila judul tidak mengandung pasangan.
 */
export function deriveCoupleInitials(input: string | CoupleInitialsInput): string {
  if (typeof input === 'string') {
    const cleaned = input.replace(COUPLE_CEREMONY_PREFIX_RE, '').trim()
    const parts = cleaned
      .split(/\s*(?:&|\+|dan)\s*/i)
      .map((s) => s.trim())
      .filter(Boolean)
    if (parts.length >= 2) {
      const a = extractNameInitial(parts[0])
      const b = extractNameInitial(parts[1])
      if (a && b) return `${a} & ${b}`
    }
    const single = extractNameInitial(cleaned)
    return single || 'A & R'
  }

  const rawTitle = (input.coverTitle ?? '').replace(COUPLE_CEREMONY_PREFIX_RE, '').trim()
  if (rawTitle) {
    const parts = rawTitle
      .split(/\s*(?:&|\+|dan)\s*/i)
      .map((s) => s.trim())
      .filter(Boolean)
    if (parts.length >= 2) {
      const a = extractNameInitial(parts[0])
      const b = extractNameInitial(parts[1])
      if (a && b) return `${a} & ${b}`
    }
  }

  const ordered: [SpouseNameLike | null | undefined, SpouseNameLike | null | undefined] =
    input.brideFirst === true ? [input.bride, input.groom] : [input.groom, input.bride]
  const firstNick = resolveSpouseNickName(ordered[0]) || resolveSpouseFullName(ordered[0])
  const secondNick = resolveSpouseNickName(ordered[1]) || resolveSpouseFullName(ordered[1])
  const a = extractNameInitial(firstNick)
  const b = extractNameInitial(secondNick)
  if (a && b) return `${a} & ${b}`

  const single = extractNameInitial(rawTitle) || a || b
  return single || 'A & R'
}

/**
 * Menyelesaikan nama pasangan bersih untuk tampilan preloader (`photo` & `minimal`),
 * menghapus awalan seperti `The Wedding of` agar tidak berulang dengan label `wedding invitation`.
 */
export function resolveCoupleDisplayNames(input: CoupleInitialsInput): string {
  const cleanedTitle = (input.coverTitle ?? '').replace(COUPLE_CEREMONY_PREFIX_RE, '').trim()
  if (cleanedTitle) {
    const parts = cleanedTitle
      .split(/\s*(?:&|\+|dan)\s*/i)
      .map((s) => s.trim())
      .filter(Boolean)
    if (parts.length >= 2) {
      return `${parts[0]} & ${parts[1]}`
    }
  }

  const ordered: [SpouseNameLike | null | undefined, SpouseNameLike | null | undefined] =
    input.brideFirst === true ? [input.bride, input.groom] : [input.groom, input.bride]
  const firstNick = resolveSpouseNickName(ordered[0])
  const secondNick = resolveSpouseNickName(ordered[1])
  if (firstNick && secondNick) return `${firstNick} & ${secondNick}`

  return cleanedTitle || 'Adinda & Raka'
}

/**
 * Resolusi URL foto untuk gaya preloader `'photo'`:
 * `preloader.photoUrl` (opsional) -> `cover.heroPhotoUrl` -> foto sampul bawaan template.
 */
export function resolvePreloaderPhotoUrl(
  config: Pick<InvitationStudioConfig, 'preloader' | 'cover'>,
  templateId: InvitationTemplateId | string,
): string {
  const preloader = resolvePreloaderConfig(config.preloader)
  if (preloader.photoUrl) return preloader.photoUrl
  const hero = sanitizeAssetUrl(config.cover.heroPhotoUrl)
  if (hero) return hero
  return TEMPLATE_SHOWCASE_MEDIA[resolveTemplateId(templateId)].hero
}

/**
 * Menyelesaikan daftar opsi pratinjau sesi (Split Invitation) untuk acara aktif:
 * - `Semua Sesi` (`'all'`)
 * - `Hanya Akad` (`'akad'`) bila sesi Akad aktif
 * - `Hanya Resepsi` (`'resepsi'`) bila sesi Resepsi aktif
 */
export function resolveSplitInvitationVariants(
  config: Pick<InvitationStudioConfig, 'schedules' | 'variants'>,
): ResolvedInvitationVariant[] {
  const out: ResolvedInvitationVariant[] = [
    {
      id: DEFAULT_INVITATION_VARIANT_ID,
      label: 'Semua Sesi',
      description: 'Menampilkan seluruh rangkaian acara yang aktif',
      sessionScope: 'all',
      isDefault: true,
      hiddenSections: [],
      sampleTableName: null,
    },
  ]

  const seen = new Set<string>([DEFAULT_INVITATION_VARIANT_ID])

  if (config.schedules.akad.enabled && !seen.has('akad')) {
    seen.add('akad')
    out.push({
      id: 'akad',
      label: 'Hanya Akad',
      description: 'Hanya menampilkan jadwal sesi Akad Nikah',
      sessionScope: 'akad',
      isDefault: false,
      hiddenSections: [],
      sampleTableName: null,
    })
  }

  if (config.schedules.resepsi.enabled && !seen.has('resepsi')) {
    seen.add('resepsi')
    out.push({
      id: 'resepsi',
      label: 'Hanya Resepsi',
      description: 'Hanya menampilkan jadwal sesi Resepsi',
      sessionScope: 'resepsi',
      isDefault: false,
      hiddenSections: [],
      sampleTableName: null,
    })
  }

  if (Array.isArray(config.variants)) {
    for (const v of config.variants) {
      const id = v.id.trim().toLowerCase()
      if (!id || id === 'vip' || seen.has(id)) continue
      seen.add(id)
      const scope: SplitInvitationSessionScope = normalizeGuestSessionScope(v.sessionScope)
      out.push({
        id,
        label: v.label.trim() || id.toUpperCase(),
        description:
          scope === 'akad'
            ? 'Hanya menampilkan jadwal sesi Akad Nikah'
            : scope === 'resepsi'
              ? 'Hanya menampilkan jadwal sesi Resepsi'
              : 'Menampilkan seluruh rangkaian acara yang aktif',
        sessionScope: scope,
        isDefault: false,
        eyebrowOverride: v.eyebrowOverride?.trim() || undefined,
        subtitleOverride: v.subtitleOverride?.trim() || undefined,
        hiddenSections: Array.isArray(v.hiddenSections) ? v.hiddenSections : [],
        sampleTableName: v.sampleTableName ?? null,
        sampleGuestName: v.sampleGuestName?.trim() || undefined,
      })
    }
  }

  return out
}

/**
 * Menerapkan sesi Split Invitation (dari `Pratinjau Sesi` Studio atau `guest.sessionScope`
 * di undangan publik) secara non-destruktif ke `InvitationStudioConfig`.
 * Mendukung nilai kanonik `'all' | 'akad' | 'resepsi'` serta alias lama `'keduanya'`.
 */
export function applyInvitationVariant(
  config: InvitationStudioConfig,
  options: {
    variantId?: string | null
    guestSessionScope?: SplitInvitationSessionScope | 'keduanya' | null
  },
): InvitationStudioConfig {
  const variants = resolveSplitInvitationVariants(config)
  const requestedId = options.variantId?.trim().toLowerCase() || ''
  const normalizedGuestScope = options.guestSessionScope
    ? normalizeGuestSessionScope(options.guestSessionScope)
    : null

  let matched: ResolvedInvitationVariant | null = null
  if (requestedId && requestedId !== DEFAULT_INVITATION_VARIANT_ID) {
    matched = variants.find((v) => v.id === requestedId) ?? null
  } else if (normalizedGuestScope === 'akad' || normalizedGuestScope === 'resepsi') {
    matched =
      variants.find((v) => !v.isDefault && v.sessionScope === normalizedGuestScope) ?? {
        id: normalizedGuestScope,
        label: normalizedGuestScope === 'akad' ? 'Hanya Akad' : 'Hanya Resepsi',
        description: '',
        sessionScope: normalizedGuestScope,
        isDefault: false,
        hiddenSections: [],
        sampleTableName: null,
      }
  }

  if (!matched || matched.isDefault) return config

  const nextSchedules =
    matched.sessionScope === 'akad'
      ? {
          ...config.schedules,
          akad: { ...config.schedules.akad, enabled: true },
          resepsi: { ...config.schedules.resepsi, enabled: false },
        }
      : matched.sessionScope === 'resepsi'
        ? {
            ...config.schedules,
            akad: { ...config.schedules.akad, enabled: false },
            resepsi: { ...config.schedules.resepsi, enabled: true },
          }
        : config.schedules

  // Selaraskan lokasi kalender (.ics) agar sesuai sesi undangan tamu
  const activeSessionSchedule =
    matched.sessionScope === 'akad'
      ? config.schedules.akad
      : matched.sessionScope === 'resepsi'
        ? config.schedules.resepsi
        : null
  const sessionLocation = activeSessionSchedule
    ? [activeSessionSchedule.venueName.trim(), activeSessionSchedule.address.trim()]
        .filter(Boolean)
        .join(', ')
    : ''
  const nextCountdown =
    activeSessionSchedule && sessionLocation
      ? { ...config.countdown, calendarLocation: sessionLocation }
      : config.countdown

  const hiddenSet = new Set<InvitationSectionId>(matched.hiddenSections)
  const nextSections =
    hiddenSet.size > 0
      ? config.sections.map((s) => (hiddenSet.has(s.id) ? { ...s, visible: false } : s))
      : config.sections

  const nextCover =
    matched.eyebrowOverride || matched.subtitleOverride
      ? {
          ...config.cover,
          eyebrow: matched.eyebrowOverride || config.cover.eyebrow,
          subtitle: matched.subtitleOverride || config.cover.subtitle,
        }
      : config.cover

  return {
    ...config,
    cover: nextCover,
    countdown: nextCountdown,
    schedules: nextSchedules,
    sections: nextSections,
  }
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

const AUTO_ID_DATE_RE =
  /^(Senin|Selasa|Rabu|Kamis|Jumat|Sabtu|Minggu),\s+\d{1,2}\s+(Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember)\s+\d{4}$/i

const TARGET_ISO_TIME_RE = /T(\d{2}:\d{2}(?::\d{2})?(?:[+-]\d{2}:\d{2}|Z)?)$/

export function isAutoFormattedIndonesianDate(value: string | null | undefined): boolean {
  if (!value) return false
  return AUTO_ID_DATE_RE.test(value.trim())
}

export function normalizeEventDateIso(eventDate?: string | null): string | null {
  if (!eventDate) return null
  const trimmed = eventDate.trim()
  if (!/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return null
  return trimmed.slice(0, 10)
}

/**
 * Menggabungkan `YYYY-MM-DD` dari `events.date` dengan jam target yang sudah
 * dipilih sebelumnya (default `09:00:00+07:00`) agar perubahan tanggal di Admin
 * selalu menjaga jam akad/resepsi yang disetel pengguna.
 */
export function applyEventDateToTargetIso(
  eventDate: string,
  existingTargetIso?: string | null,
): string {
  const datePart = normalizeEventDateIso(eventDate)
  if (!datePart) return existingTargetIso?.trim() || deriveTargetIso(null)
  const timeMatch = existingTargetIso?.trim().match(TARGET_ISO_TIME_RE)
  const timeSuffix = timeMatch ? timeMatch[1] : '09:00:00+07:00'
  return `${datePart}T${timeSuffix}`
}

function deriveTargetIso(eventDate?: string | null): string {
  const normalized = normalizeEventDateIso(eventDate)
  if (normalized) {
    return `${normalized}T09:00:00+07:00`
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

/**
 * Normalisasi mode media hero: bila `heroVideoUrl` berisi video langsung yang valid
 * dan mode belum diisi eksplisit (data lama), anggap secara aman 'video'.
 * Nilai tak dikenal selalu jatuh ke 'photo' agar sampul tidak pernah kosong.
 */
export function resolveHeroMediaType(
  rawMediaType: unknown,
  rawVideoUrl: unknown,
): InvitationHeroMediaType {
  if (typeof rawMediaType === 'string' && rawMediaType.trim()) {
    return rawMediaType === 'video' ? 'video' : 'photo'
  }
  return sanitizeHeroVideoUrl(cleanStr(rawVideoUrl)) ? 'video' : 'photo'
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
  const rawSync = (r.sync && typeof r.sync === 'object' ? r.sync : null) as Record<
    string,
    unknown
  > | null

  // Single Source of Truth: tanggal & nama acara live selalu tersambung kecuali ada override manual
  const liveEventName = cleanStr(ctx.eventName)
  const liveDateIso = normalizeEventDateIso(ctx.eventDate)
  const liveDateLabel = liveDateIso ? formatDate(liveDateIso) : ''

  const savedCoverTitle = cleanStr(rawCover.title)
  const savedLegacyCouple = cleanStr(r.coupleNames)
  const prevSyncedName = cleanStr(rawSync?.syncedEventName)
  const customCoverTitle: boolean =
    typeof rawSync?.customCoverTitle === 'boolean'
      ? rawSync.customCoverTitle
      : r.version === 2 && Boolean(savedCoverTitle)
        ? Boolean(
            liveEventName &&
              savedCoverTitle.toLowerCase() !== liveEventName.toLowerCase() &&
              savedCoverTitle.toLowerCase() !== 'adinda & raka',
          )
        : false

  const resolvedCoverTitle =
    !customCoverTitle && liveEventName
      ? liveEventName
      : savedCoverTitle || savedLegacyCouple || liveEventName || 'Adinda & Raka'

  const savedCoverDate = cleanStr(rawCover.dateLabel) || cleanStr(r.eventDate)
  const customCoverDate: boolean =
    typeof rawSync?.customCoverDate === 'boolean'
      ? rawSync.customCoverDate
      : Boolean(
          liveDateLabel &&
            savedCoverDate &&
            savedCoverDate !== liveDateLabel &&
            !isAutoFormattedIndonesianDate(savedCoverDate),
        )
  const resolvedCoverDateLabel =
    !customCoverDate && liveDateLabel
      ? liveDateLabel
      : savedCoverDate || liveDateLabel || 'Sabtu, 24 Mei 2026'

  const savedTargetIso = cleanStr(rawCountdown.targetIso)
  const customCountdownTarget: boolean =
    typeof rawSync?.customCountdownTarget === 'boolean' ? rawSync.customCountdownTarget : false
  const resolvedTargetIso =
    !customCountdownTarget && liveDateIso
      ? applyEventDateToTargetIso(liveDateIso, savedTargetIso)
      : savedTargetIso || deriveTargetIso(liveDateIso)

  const savedAkadDate = cleanStr(rawAkad.dateLabel)
  const customAkadDate: boolean =
    typeof rawSync?.customAkadDate === 'boolean'
      ? rawSync.customAkadDate
      : Boolean(
          liveDateLabel &&
            savedAkadDate &&
            savedAkadDate !== liveDateLabel &&
            !isAutoFormattedIndonesianDate(savedAkadDate),
        )
  const resolvedAkadDateLabel =
    !customAkadDate && liveDateLabel ? liveDateLabel : savedAkadDate || resolvedCoverDateLabel

  const savedResepsiDate = cleanStr(rawResepsi.dateLabel)
  const customResepsiDate: boolean =
    typeof rawSync?.customResepsiDate === 'boolean'
      ? rawSync.customResepsiDate
      : Boolean(
          liveDateLabel &&
            savedResepsiDate &&
            savedResepsiDate !== liveDateLabel &&
            !isAutoFormattedIndonesianDate(savedResepsiDate),
        )
  const resolvedResepsiDateLabel =
    !customResepsiDate && liveDateLabel
      ? liveDateLabel
      : savedResepsiDate || resolvedCoverDateLabel

  const hasExplicitCoupleSource = Boolean(savedLegacyCouple || liveEventName || savedCoverTitle)
  const legacyCouple = resolvedCoverTitle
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

  const legacyTime = cleanStr(r.eventTime) || '11.00 – 14.00 WIB'
  const legacyVenue = cleanStr(r.venueName) || 'Grand Ballroom Hotel Mulia'
  const legacyAddress =
    cleanStr(r.venueAddress) || 'Jl. Asia Afrika No. 8, Senayan, Jakarta Pusat'
  const legacyMaps = cleanStr(r.mapsUrl)
  const legacyDressCode = cleanStr(r.dressCode)
  const legacyWelcomeNote = cleanStr(r.welcomeNote)
  const legacyGiftBank = cleanStr(r.giftBankInfo)
  const fallbackHero = ctx.welcomeBackdropUrls?.find((u) => Boolean(u?.trim())) ?? ''

  const savedCalTitle = cleanStr(rawCountdown.calendarTitle)
  const syncedCalTitle =
    !savedCalTitle ||
    (prevSyncedName &&
      savedCalTitle.toLowerCase() === `pernikahan ${prevSyncedName}`.toLowerCase())
      ? `Pernikahan ${resolvedCoverTitle}`
      : savedCalTitle

  const savedCalDesc = cleanStr(rawCountdown.calendarDescription)
  const syncedCalDesc =
    !savedCalDesc ||
    (prevSyncedName &&
      savedCalDesc.toLowerCase().startsWith(`undangan pernikahan ${prevSyncedName.toLowerCase()}.`))
      ? `Undangan Pernikahan ${resolvedCoverTitle}. Simpan Kartu QR Hari-H untuk registrasi cepat di lokasi.`
      : savedCalDesc

  const syncMeta: InvitationEventSyncMeta = {
    syncedEventDate: liveDateIso ?? (normalizeEventDateIso(cleanStr(rawSync?.syncedEventDate)) || null),
    syncedEventName: liveEventName || (prevSyncedName || null),
    customCoverDate,
    customCountdownTarget,
    customAkadDate,
    customResepsiDate,
    customCoverTitle,
  }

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

  // Gift accounts — bila belum pernah diisi, sediakan rekening contoh jelas (1111111111 / 2222222222)
  // agar seksi Tanda Kasih langsung tampil utuh secara bawaan di semua template.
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
        if (parsedLegacy) return [parsedLegacy]
        return [
          {
            id: 'demo-bank-1',
            bankName: 'Bank BCA (Contoh)',
            accountNumber: '1111111111',
            accountHolder: `${firstName} (Contoh)`,
          },
          {
            id: 'demo-bank-2',
            bankName: 'Bank Mandiri (Contoh)',
            accountNumber: '2222222222',
            accountHolder: `${secondName} (Contoh)`,
          },
        ]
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

  const waShareThumbnailUrl = cleanStr(r.waShareThumbnailUrl)
  const rawWaThumbBytes = r.waShareThumbnailBytes
  const waShareThumbnailBytes =
    waShareThumbnailUrl &&
    typeof rawWaThumbBytes === 'number' &&
    Number.isFinite(rawWaThumbBytes) &&
    rawWaThumbBytes > 0
      ? Math.round(rawWaThumbBytes)
      : undefined

  const preloader = resolvePreloaderConfig(r.preloader)

  const validSectionSet = new Set<InvitationSectionId>(DEFAULT_SECTION_ORDER)
  const parsedVariants: InvitationVariantConfig[] | undefined = Array.isArray(r.variants)
    ? r.variants
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .slice(0, 8)
        .map((item, idx): InvitationVariantConfig => {
          const sessionScope: SplitInvitationSessionScope = normalizeGuestSessionScope(
            item.sessionScope,
          )
          const hiddenSections = Array.isArray(item.hiddenSections)
            ? item.hiddenSections.filter(
                (sec): sec is InvitationSectionId =>
                  typeof sec === 'string' && validSectionSet.has(sec as InvitationSectionId),
              )
            : undefined
          return {
            id: cleanStr(item.id).toLowerCase() || `variant-${idx + 1}`,
            label: cleanStr(item.label) || `Versi ${idx + 1}`,
            sessionScope,
            eyebrowOverride: cleanStr(item.eyebrowOverride) || undefined,
            subtitleOverride: cleanStr(item.subtitleOverride) || undefined,
            hiddenSections: hiddenSections && hiddenSections.length > 0 ? hiddenSections : undefined,
            sampleTableName:
              typeof item.sampleTableName === 'string' && item.sampleTableName.trim()
                ? item.sampleTableName.trim()
                : null,
            sampleGuestName: cleanStr(item.sampleGuestName) || undefined,
          }
        })
    : undefined

  return {
    version: 2,
    desktopBackdropUrl: cleanStr(r.desktopBackdropUrl) || cleanStr(rawCover.desktopBackdropUrl),
    waShareThumbnailUrl,
    waShareThumbnailBytes,
    sync: syncMeta,
    style: {
      accentColor: accentHex,
      fontPairing,
      coverScrim,
    },
    sections,
    cover: {
      eyebrow: cleanStr(rawCover.eyebrow) || 'The Wedding of',
      title: resolvedCoverTitle,
      subtitle:
        cleanStr(rawCover.subtitle) ||
        'Dengan memohon rahmat dan ridho Tuhan Yang Maha Esa, kami mengundang Anda menghadiri hari bahagia kami.',
      dateLabel: resolvedCoverDateLabel,
      heroPhotoUrl: cleanStr(rawCover.heroPhotoUrl) || fallbackHero,
      heroMediaType: resolveHeroMediaType(rawCover.heroMediaType, rawCover.heroVideoUrl),
      heroVideoUrl: cleanStr(rawCover.heroVideoUrl),
      useVideoOnDesktopStage: rawCover.useVideoOnDesktopStage !== false,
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
      brideFirst: rawCouple.brideFirst === true,
      showPhotos: rawCouple.showPhotos !== false,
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
      targetIso: resolvedTargetIso,
      calendarTitle: syncedCalTitle,
      calendarLocation:
        cleanStr(rawCountdown.calendarLocation) ||
        [legacyVenue, legacyAddress].filter(Boolean).join(', '),
      calendarDescription: syncedCalDesc,
    },
    schedules: {
      showMap: rawSchedules.showMap !== false,
      akad: {
        enabled: rawAkad.enabled !== false,
        title: cleanStr(rawAkad.title) || 'Akad Nikah',
        dateLabel: resolvedAkadDateLabel,
        timeLabel: cleanStr(rawAkad.timeLabel) || '08.00 – 10.00 WIB',
        venueName: cleanStr(rawAkad.venueName) || legacyVenue,
        address: cleanStr(rawAkad.address) || legacyAddress,
        mapsUrl: cleanStr(rawAkad.mapsUrl) || legacyMaps,
      },
      resepsi: {
        enabled: rawResepsi.enabled !== false,
        title: cleanStr(rawResepsi.title) || 'Resepsi Pernikahan',
        dateLabel: resolvedResepsiDateLabel,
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
    preloader,
    ...(parsedVariants && parsedVariants.length > 0 ? { variants: parsedVariants } : {}),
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
    waShareThumbnailUrl: cfg.waShareThumbnailUrl.trim() || undefined,
    waShareThumbnailBytes:
      cfg.waShareThumbnailUrl.trim() &&
      typeof cfg.waShareThumbnailBytes === 'number' &&
      Number.isFinite(cfg.waShareThumbnailBytes) &&
      cfg.waShareThumbnailBytes > 0
        ? Math.round(cfg.waShareThumbnailBytes)
        : undefined,
    sync: cfg.sync,
    style: cfg.style,
    sections: cfg.sections,
    cover: {
      ...cfg.cover,
      heroMediaType: resolveHeroMediaType(cfg.cover.heroMediaType, cfg.cover.heroVideoUrl),
      heroVideoUrl: sanitizeHeroVideoUrl(cfg.cover.heroVideoUrl) ?? '',
    },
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
    preloader: resolvePreloaderConfig(cfg.preloader),
    ...(cfg.variants && cfg.variants.length > 0 ? { variants: cfg.variants } : {}),
    customAssets: cfg.customAssets,
  }
}

/**
 * Menyinkronkan `invitation_config` secara cerdas ketika Admin memperbarui
 * `events.name` atau `events.date` di Panel Admin (Single Source of Truth).
 *
 * - Untuk acara v1/baru yang belum pernah disimpan di Studio, memperbarui kunci
 *   v1 (`coupleNames`, `eventDate`) + metadata `sync` agar ringan & langsung
 *   sinkron di Quick QR, Layar Sapa, dan Studio.
 * - Untuk acara v2 yang sudah disimpan di Studio, menyelaraskan `cover.title`,
 *   `cover.dateLabel`, `countdown.targetIso`, `countdown.calendarTitle`, dan
 *   `schedules.akad/resepsi.dateLabel` selama bidang terkait tidak diubah manual.
 */
export function syncInvitationConfigWithEvent(
  rawConfig: unknown,
  params: {
    prevEventName?: string | null
    prevEventDate?: string | null
    nextEventName?: string | null
    nextEventDate?: string | null
    welcomeBackdropUrls?: string[]
    templateId?: InvitationTemplateId | string
  },
): InvitationConfig {
  const r = rawConfig && typeof rawConfig === 'object' ? { ...(rawConfig as Record<string, unknown>) } : {}
  const prevName = cleanStr(params.prevEventName)
  const nextName = cleanStr(params.nextEventName) || prevName
  const prevDateIso = normalizeEventDateIso(params.prevEventDate)
  const nextDateIso =
    params.nextEventDate !== undefined
      ? normalizeEventDateIso(params.nextEventDate)
      : prevDateIso
  const prevDateLabel = prevDateIso ? formatDate(prevDateIso) : ''
  const nextDateLabel = nextDateIso ? formatDate(nextDateIso) : ''

  const rawSync = (r.sync && typeof r.sync === 'object' ? { ...(r.sync as Record<string, unknown>) } : {}) as Record<
    string,
    unknown
  >

  // Jika konfigurasi lama (pre-Phase 5) menyimpan persis nama/tanggal acara lama,
  // pastikan status override manualnya false agar ikut bergerak ke data baru.
  const rawCover = (r.cover && typeof r.cover === 'object' ? r.cover : {}) as Record<string, unknown>
  const rawSchedules = (r.schedules && typeof r.schedules === 'object' ? r.schedules : {}) as Record<
    string,
    unknown
  >
  const rawAkad = (rawSchedules.akad && typeof rawSchedules.akad === 'object'
    ? rawSchedules.akad
    : {}) as Record<string, unknown>
  const rawResepsi = (rawSchedules.resepsi && typeof rawSchedules.resepsi === 'object'
    ? rawSchedules.resepsi
    : {}) as Record<string, unknown>

  const savedTitle = cleanStr(rawCover.title) || cleanStr(r.coupleNames)
  if (typeof rawSync.customCoverTitle !== 'boolean') {
    if (
      !savedTitle ||
      (prevName && savedTitle.toLowerCase() === prevName.toLowerCase()) ||
      savedTitle.toLowerCase() === 'adinda & raka' ||
      r.version !== 2
    ) {
      rawSync.customCoverTitle = false
    }
  }
  const savedDate = cleanStr(rawCover.dateLabel) || cleanStr(r.eventDate)
  if (typeof rawSync.customCoverDate !== 'boolean') {
    if (
      !savedDate ||
      (prevDateLabel && savedDate === prevDateLabel) ||
      isAutoFormattedIndonesianDate(savedDate)
    ) {
      rawSync.customCoverDate = false
    }
  }
  if (typeof rawSync.customCountdownTarget !== 'boolean') {
    rawSync.customCountdownTarget = false
  }
  const savedAkad = cleanStr(rawAkad.dateLabel)
  if (typeof rawSync.customAkadDate !== 'boolean') {
    if (!savedAkad || (prevDateLabel && savedAkad === prevDateLabel) || isAutoFormattedIndonesianDate(savedAkad)) {
      rawSync.customAkadDate = false
    }
  }
  const savedResepsi = cleanStr(rawResepsi.dateLabel)
  if (typeof rawSync.customResepsiDate !== 'boolean') {
    if (
      !savedResepsi ||
      (prevDateLabel && savedResepsi === prevDateLabel) ||
      isAutoFormattedIndonesianDate(savedResepsi)
    ) {
      rawSync.customResepsiDate = false
    }
  }
  if (prevName && !cleanStr(rawSync.syncedEventName)) {
    rawSync.syncedEventName = prevName
  }
  if (prevDateIso && !cleanStr(rawSync.syncedEventDate)) {
    rawSync.syncedEventDate = prevDateIso
  }

  // Konfigurasi v1/ringkas yang belum pernah disimpan di Studio v2: cukup selaraskan v1 + sync
  if (r.version !== 2) {
    const out: InvitationConfig = {
      ...(r as InvitationConfig),
      sync: {
        syncedEventDate: nextDateIso,
        syncedEventName: nextName || null,
        customCoverDate: rawSync.customCoverDate === true,
        customCountdownTarget: rawSync.customCountdownTarget === true,
        customAkadDate: rawSync.customAkadDate === true,
        customResepsiDate: rawSync.customResepsiDate === true,
        customCoverTitle: rawSync.customCoverTitle === true,
      },
    }
    if (rawSync.customCoverTitle !== true && nextName) {
      out.coupleNames = nextName
    }
    if (rawSync.customCoverDate !== true) {
      if (nextDateLabel) out.eventDate = nextDateLabel
      else delete out.eventDate
    }
    return out
  }

  // Konfigurasi v2 lengkap: hidrasi ulang dengan data baru dan serialisasikan kembali
  const prepared = { ...r, sync: rawSync }
  const hydrated = hydrateInvitationConfig(prepared, {
    eventName: nextName,
    eventDate: nextDateIso,
    welcomeBackdropUrls: params.welcomeBackdropUrls,
    templateId: params.templateId,
  })
  return serializeInvitationConfig(hydrated)
}

/**
 * Resolusi nama pasangan & tanggal tampil live untuk Kartu QR Cepat (`?qr=1`),
 * Layar Sapa TV, & header Portal Pengantin tanpa memuat bundel template penuh.
 */
export function resolveLiveEventDisplay(params: {
  eventName?: string | null
  eventDate?: string | null
  invitationConfig?: InvitationConfig | null
}): { coupleNames: string; eventDateLabel: string; venueName: string } {
  const cfg = (params.invitationConfig ?? {}) as Record<string, unknown>
  const rawSync = (cfg.sync && typeof cfg.sync === 'object' ? cfg.sync : null) as Record<
    string,
    unknown
  > | null
  const rawCover = (cfg.cover && typeof cfg.cover === 'object' ? cfg.cover : {}) as Record<
    string,
    unknown
  >

  const liveName = cleanStr(params.eventName)
  const liveDateIso = normalizeEventDateIso(params.eventDate)
  const liveDateLabel = liveDateIso ? formatDate(liveDateIso) : ''

  const savedTitle = cleanStr(rawCover.title) || cleanStr(cfg.coupleNames)
  const customTitle =
    typeof rawSync?.customCoverTitle === 'boolean'
      ? rawSync.customCoverTitle
      : cfg.version === 2 && Boolean(savedTitle && liveName && savedTitle.toLowerCase() !== liveName.toLowerCase())

  const coupleNames =
    !customTitle && liveName ? liveName : savedTitle || liveName || ''

  const savedDate = cleanStr(rawCover.dateLabel) || cleanStr(cfg.eventDate)
  const customDate =
    typeof rawSync?.customCoverDate === 'boolean'
      ? rawSync.customCoverDate
      : Boolean(liveDateLabel && savedDate && savedDate !== liveDateLabel && !isAutoFormattedIndonesianDate(savedDate))

  const eventDateLabel =
    !customDate && liveDateLabel ? liveDateLabel : savedDate || liveDateLabel || ''

  const venueName = cleanStr(cfg.venueName)
  return { coupleNames, eventDateLabel, venueName }
}

/* --------------------- Validasi Hak Paket & Kuota Sisi Klien --------------------- */

export type InvitationValidationResult =
  | { ok: true }
  | {
      ok: false
      code:
        | 'MODULE_DISABLED'
        | 'TEMPLATE_LOCKED'
        | 'PHOTO_QUOTA_EXCEEDED'
        | 'ASSET_QUOTA_EXCEEDED'
        | 'VIDEO_LOCKED'
      message: string
    }

export function validateInvitationAgainstEntitlements(params: {
  templateId: InvitationTemplateId
  config: InvitationStudioConfig
  entitlements: InvitationEntitlements
  eventEntitlements?: EventEntitlements | null
}): InvitationValidationResult {
  const { templateId, config, entitlements, eventEntitlements } = params

  if (eventEntitlements) {
    if (!eventEntitlements.invitation) {
      return {
        ok: false,
        code: 'MODULE_DISABLED',
        message: 'Modul Undangan Digital belum aktif pada paket acara ini.',
      }
    }

    const meta = getTemplateMeta(templateId)
    if (!canAccessThemeTier(eventEntitlements.theme_tier, meta.tier)) {
      const requiredTierLabel = THEME_TIER_LABELS[meta.tier]
      return {
        ok: false,
        code: 'TEMPLATE_LOCKED',
        message: `Tema ini tersedia di paket ${requiredTierLabel} — hubungi admin NERO untuk upgrade.`,
      }
    }

    if (eventEntitlements.max_assets !== null) {
      const assetCount = countInvitationAssets(config)
      if (assetCount > eventEntitlements.max_assets) {
        return {
          ok: false,
          code: 'ASSET_QUOTA_EXCEEDED',
          message: `Jumlah aset undangan (${assetCount} aset) melebihi batas paket (${eventEntitlements.max_assets} aset). Hapus sebagian media atau upgrade paket.`,
        }
      }
    }

    // Fitur inti (Video, Musik Kustom, Split Invitation, RSVP, Ucapan, Peta, Hitung Mundur)
    // selalu terbuka selama `invitation: true`.
    return { ok: true }
  }

  if (!isTemplateAllowed(templateId, entitlements.allowedTemplates)) {
    const meta = getTemplateMeta(templateId)
    return {
      ok: false,
      code: 'TEMPLATE_LOCKED',
      message: `Tema "${meta.name}" belum dibuka untuk acara Anda. Anda tetap dapat melihat pratinjau langsung, atau ajukan pembelian tema di Katalog Tema untuk mempublikasikannya.`,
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
