/**
 * Skema terpadu Paket Preset & Granular Entitlements NERO.
 *
 * Satu sumber kebenaran untuk:
 * - 5 preset paket bawaan (`invitation_lite`, `invitation_signature`,
 *   `invitation_exclusive`, `guestbook_only`, `full_suite`) + `custom`
 * - Hierarki tier tema (`standard < signature < exclusive`)
 * - Resolusi defensif untuk baris legacy/null (aman jatuh ke `full_suite`)
 * - Deteksi otomatis kecocokan preset & ringkasan lencana UI Konsol Superadmin
 *
 * Catatan kebijakan produk:
 * - Fitur inti Undangan (Video Section, Custom Music Upload, Split Invitation,
 *   Nama Tamu Personal, Online RSVP, Ucapan & Doa, Peta, Hitung Mundur,
 *   Studio Undangan, dan Portal Pengantin) SELALU terbuka saat `invitation: true`.
 * - Fitur inti Guestbook (QR Check-in, Meja Regis, PIN Kru/Usher, Walk-in,
 *   Ekspor Kehadiran) SELALU terbuka saat `guestbook: true`.
 */

export type PackagePreset =
  | 'invitation_lite'
  | 'invitation_signature'
  | 'invitation_exclusive'
  | 'guestbook_only'
  | 'full_suite'
  | 'custom'

export type BuiltInPackagePreset = Exclude<PackagePreset, 'custom'>

export type ThemeTier = 'standard' | 'signature' | 'exclusive'

export interface EventEntitlements {
  // Modul utama
  invitation: boolean
  guestbook: boolean
  album: boolean
  // Kapabilitas Undangan Digital (aktif bila `invitation: true`)
  theme_tier: ThemeTier
  /** Batas jumlah aset media undangan; `null` berarti tanpa batas (unlimited). */
  max_assets: number | null
  digital_gift: boolean
  // Kapabilitas Buku Tamu Digital (aktif bila `guestbook: true`)
  seating: boolean
  welcome_screen: boolean
}

export const BUILT_IN_PACKAGE_PRESETS: readonly BuiltInPackagePreset[] = [
  'invitation_lite',
  'invitation_signature',
  'invitation_exclusive',
  'guestbook_only',
  'full_suite',
] as const

export const ALL_PACKAGE_PRESETS: readonly PackagePreset[] = [
  ...BUILT_IN_PACKAGE_PRESETS,
  'custom',
] as const

export const THEME_TIERS: readonly ThemeTier[] = [
  'standard',
  'signature',
  'exclusive',
] as const

export const THEME_TIER_RANK: Readonly<Record<ThemeTier, number>> = {
  standard: 1,
  signature: 2,
  exclusive: 3,
}

export const THEME_TIER_LABELS: Readonly<Record<ThemeTier, string>> = {
  standard: 'Standard',
  signature: 'Signature',
  exclusive: 'Exclusive',
}

export function isValidPackagePreset(value: unknown): value is PackagePreset {
  return (
    value === 'invitation_lite' ||
    value === 'invitation_signature' ||
    value === 'invitation_exclusive' ||
    value === 'guestbook_only' ||
    value === 'full_suite' ||
    value === 'custom'
  )
}

export function isBuiltInPackagePreset(value: unknown): value is BuiltInPackagePreset {
  return isValidPackagePreset(value) && value !== 'custom'
}

export function isValidThemeTier(value: unknown): value is ThemeTier {
  return value === 'standard' || value === 'signature' || value === 'exclusive'
}

/**
 * Memeriksa apakah tier tema yang diizinkan paket (`allowedTier`)
 * dapat mengakses tema dengan tier tertentu (`templateTier`).
 * Hierarki: `exclusive >= signature >= standard`.
 */
export function canAccessThemeTier(allowedTier: ThemeTier, templateTier: ThemeTier): boolean {
  return THEME_TIER_RANK[allowedTier] >= THEME_TIER_RANK[templateTier]
}

export const PACKAGE_PRESETS: Readonly<Record<BuiltInPackagePreset, EventEntitlements>> = {
  invitation_lite: {
    invitation: true,
    guestbook: false,
    album: false,
    theme_tier: 'standard',
    max_assets: 75,
    digital_gift: false,
    seating: false,
    welcome_screen: false,
  },
  invitation_signature: {
    invitation: true,
    guestbook: false,
    album: false,
    theme_tier: 'signature',
    max_assets: 75,
    digital_gift: true,
    seating: false,
    welcome_screen: false,
  },
  invitation_exclusive: {
    invitation: true,
    guestbook: false,
    album: true,
    theme_tier: 'exclusive',
    max_assets: null,
    digital_gift: true,
    seating: false,
    welcome_screen: false,
  },
  guestbook_only: {
    invitation: false,
    guestbook: true,
    album: false,
    theme_tier: 'standard',
    max_assets: 0,
    digital_gift: false,
    seating: true,
    welcome_screen: true,
  },
  full_suite: {
    invitation: true,
    guestbook: true,
    album: true,
    theme_tier: 'exclusive',
    max_assets: null,
    digital_gift: true,
    seating: true,
    welcome_screen: true,
  },
}

export interface PackagePresetMeta {
  id: PackagePreset
  label: string
  pillLabel: string
  subtitle: string
  suggestedRetentionDays: 120 | 365
}

export const PACKAGE_PRESET_META: Readonly<Record<PackagePreset, PackagePresetMeta>> = {
  invitation_lite: {
    id: 'invitation_lite',
    label: 'Invitation Lite',
    pillLabel: 'Lite',
    subtitle: '75 Aset · Tema Standard · 120 Hari',
    suggestedRetentionDays: 120,
  },
  invitation_signature: {
    id: 'invitation_signature',
    label: 'Invitation Signature',
    pillLabel: 'Signature',
    subtitle: '75 Aset · Tema Signature · Digital Gift · 120 Hari',
    suggestedRetentionDays: 120,
  },
  invitation_exclusive: {
    id: 'invitation_exclusive',
    label: 'Invitation Exclusive',
    pillLabel: 'Exclusive',
    subtitle: 'Unlimited Aset · Semua Tema · Live Album · 365 Hari',
    suggestedRetentionDays: 365,
  },
  guestbook_only: {
    id: 'guestbook_only',
    label: 'Guestbook Only',
    pillLabel: 'Guestbook',
    subtitle: 'QR Check-in · Seating · Layar Sapa · 120 Hari',
    suggestedRetentionDays: 120,
  },
  full_suite: {
    id: 'full_suite',
    label: 'Full Suite',
    pillLabel: 'Full Suite',
    subtitle: 'Semua Modul · Unlimited Aset · 365 Hari',
    suggestedRetentionDays: 365,
  },
  custom: {
    id: 'custom',
    label: 'Custom',
    pillLabel: 'Custom',
    subtitle: 'Kombinasi modul & add-on kustom',
    suggestedRetentionDays: 120,
  },
}

export function getPresetEntitlements(preset: BuiltInPackagePreset): EventEntitlements {
  return { ...PACKAGE_PRESETS[preset] }
}

/**
 * Mengembalikan siklus retensi saranan (120 atau 365 hari) berdasarkan preset
 * atau kombinasi hak kustom.
 */
export function getSuggestedRetentionDays(
  preset: PackagePreset,
  entitlements?: EventEntitlements | null,
): 120 | 365 {
  if (isBuiltInPackagePreset(preset)) {
    return PACKAGE_PRESET_META[preset].suggestedRetentionDays
  }
  if (
    entitlements &&
    (entitlements.album ||
      (entitlements.invitation &&
        (entitlements.theme_tier === 'exclusive' || entitlements.max_assets === null)))
  ) {
    return 365
  }
  return 120
}

function parseMaxAssets(value: unknown, fallback: number | null): number | null {
  if (value === null) return null
  if (value === undefined || value === '') return fallback
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(0, Math.min(100_000, Math.round(n)))
}

/**
 * Menormalkan hak akses mentah dengan menyelaraskan sub-kapabilitas bila modul
 * induknya mati agar perbandingan preset dan penegakan izin konsisten.
 */
export function normalizeEntitlements(
  raw: Partial<EventEntitlements> | Record<string, unknown> | null | undefined,
  fallbackPreset: BuiltInPackagePreset = 'full_suite',
): EventEntitlements {
  const base = PACKAGE_PRESETS[fallbackPreset]
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...base }
  }
  const obj = raw as Record<string, unknown>
  const hasAnyKnownKey =
    'invitation' in obj ||
    'guestbook' in obj ||
    'album' in obj ||
    'theme_tier' in obj ||
    'max_assets' in obj ||
    'digital_gift' in obj ||
    'seating' in obj ||
    'welcome_screen' in obj

  if (!hasAnyKnownKey) {
    return { ...base }
  }

  const invitation = typeof obj.invitation === 'boolean' ? obj.invitation : base.invitation
  const guestbook = typeof obj.guestbook === 'boolean' ? obj.guestbook : base.guestbook
  const album = typeof obj.album === 'boolean' ? obj.album : base.album
  const theme_tier: ThemeTier = isValidThemeTier(obj.theme_tier) ? obj.theme_tier : base.theme_tier
  const max_assets =
    'max_assets' in obj ? parseMaxAssets(obj.max_assets, base.max_assets) : base.max_assets
  const digital_gift = typeof obj.digital_gift === 'boolean' ? obj.digital_gift : base.digital_gift
  const seating = typeof obj.seating === 'boolean' ? obj.seating : base.seating
  const welcome_screen =
    typeof obj.welcome_screen === 'boolean' ? obj.welcome_screen : base.welcome_screen

  return {
    invitation,
    guestbook,
    album,
    theme_tier: invitation ? theme_tier : 'standard',
    max_assets: invitation ? max_assets : 0,
    digital_gift: invitation ? digital_gift : false,
    seating: guestbook ? seating : false,
    welcome_screen: guestbook ? welcome_screen : false,
  }
}

export interface EventEntitlementsSource {
  packagePreset?: unknown
  package_preset?: unknown
  entitlements?: unknown
}

/**
 * Menyelesaikan `EventEntitlements` dari baris acara (camelCase atau snake_case).
 * Baris null, undefined, kosong (`{}`), atau legacy secara aman jatuh ke `full_suite`
 * agar acara yang sudah berjalan & acara demo tetap utuh.
 */
export function resolveEventEntitlements(
  event: EventEntitlementsSource | null | undefined,
): EventEntitlements {
  if (!event || typeof event !== 'object') {
    return getPresetEntitlements('full_suite')
  }
  const rawPreset = event.packagePreset ?? event.package_preset
  const fallbackPreset: BuiltInPackagePreset = isBuiltInPackagePreset(rawPreset)
    ? rawPreset
    : 'full_suite'

  const rawEnt = event.entitlements
  if (!rawEnt || typeof rawEnt !== 'object' || Array.isArray(rawEnt)) {
    return getPresetEntitlements(fallbackPreset)
  }

  return normalizeEntitlements(rawEnt as Record<string, unknown>, fallbackPreset)
}

/**
 * Menyelesaikan `PackagePreset` yang efektif dari baris acara:
 * bila kolom `package_preset` valid dan konsisten digunakan, atau dihitung dari `entitlements`.
 */
export function resolveEventPackagePreset(
  event: EventEntitlementsSource | null | undefined,
): PackagePreset {
  if (!event || typeof event !== 'object') return 'full_suite'
  const resolved = resolveEventEntitlements(event)
  return detectMatchingPreset(resolved)
}

/**
 * Mendeteksi apakah kombinasi `EventEntitlements` cocok persis dengan salah satu
 * dari 5 preset bawaan, atau mengembalikan `'custom'`.
 */
export function detectMatchingPreset(entitlements: EventEntitlements): PackagePreset {
  const norm = normalizeEntitlements(entitlements, 'full_suite')
  for (const presetId of BUILT_IN_PACKAGE_PRESETS) {
    const target = PACKAGE_PRESETS[presetId]
    if (
      norm.invitation === target.invitation &&
      norm.guestbook === target.guestbook &&
      norm.album === target.album &&
      norm.theme_tier === target.theme_tier &&
      norm.max_assets === target.max_assets &&
      norm.digital_gift === target.digital_gift &&
      norm.seating === target.seating &&
      norm.welcome_screen === target.welcome_screen
    ) {
      return presetId
    }
  }
  return 'custom'
}

export type ActiveModuleChip = 'Undangan' | 'Guestbook' | 'Album'

/** Chip modul aktif ringkas untuk baris daftar acara di Konsol Superadmin. */
export function getActiveModuleChips(entitlements: EventEntitlements): ActiveModuleChip[] {
  const chips: ActiveModuleChip[] = []
  if (entitlements.invitation) chips.push('Undangan')
  if (entitlements.guestbook) chips.push('Guestbook')
  if (entitlements.album) chips.push('Album')
  return chips
}

/**
 * Ringkasan lencana manusiawi singkat untuk UI Konsol Superadmin & pratinjau paket.
 */
export function summarizeEntitlements(entitlements: EventEntitlements): string[] {
  const badges: string[] = []
  if (entitlements.invitation) {
    const assetLabel =
      entitlements.max_assets === null
        ? 'Unlimited Aset'
        : `${entitlements.max_assets} Aset`
    badges.push(`Undangan · ${THEME_TIER_LABELS[entitlements.theme_tier]} · ${assetLabel}`)
    if (entitlements.digital_gift) {
      badges.push('Digital Gift')
    }
  }
  if (entitlements.guestbook) {
    badges.push('QR Check-in')
    if (entitlements.seating) badges.push('Seating')
    if (entitlements.welcome_screen) badges.push('Layar Sapa')
  }
  if (entitlements.album) {
    badges.push('Live Album')
  }
  return badges
}

/**
 * Pratinjau 1 baris untuk Konsol Superadmin:
 * "Aktif untuk Pengantin: Undangan (Signature · 75 Aset), Digital Gift, Live Album"
 */
export function formatCoupleActivePreview(entitlements: EventEntitlements): string {
  const items: string[] = []
  if (entitlements.invitation) {
    const tier = THEME_TIER_LABELS[entitlements.theme_tier]
    const assets =
      entitlements.max_assets === null
        ? 'Unlimited Aset'
        : `${entitlements.max_assets} Aset`
    items.push(`Undangan Digital (${tier}, ${assets})`)
    if (entitlements.digital_gift) items.push('Digital Gift')
    items.push('Daftar Tamu Undangan & Ucapan')
  }
  if (entitlements.guestbook) {
    const sub: string[] = ['QR Check-in']
    if (entitlements.seating) sub.push('Seating')
    if (entitlements.welcome_screen) sub.push('Layar Sapa')
    items.push(`Guestbook (${sub.join(' · ')})`)
  }
  if (entitlements.album) {
    items.push('Live Wedding Album')
  }
  if (items.length === 0) return 'Belum ada modul aktif'
  return items.join(' · ')
}

/* --------------------- Helper Gating Produk & Peran --------------------- */

export function canUseInvitation(ent: EventEntitlements): boolean {
  return ent.invitation === true
}

export function canUseGuestbook(ent: EventEntitlements): boolean {
  return ent.guestbook === true
}

export function canUseAlbum(ent: EventEntitlements): boolean {
  return ent.album === true
}

export function canUseDigitalGift(ent: EventEntitlements): boolean {
  return ent.invitation === true && ent.digital_gift === true
}

export function canUseSeating(ent: EventEntitlements): boolean {
  return ent.guestbook === true && ent.seating === true
}

export function canUseWelcomeScreen(ent: EventEntitlements): boolean {
  return ent.guestbook === true && ent.welcome_screen === true
}

/** True untuk acara khusus Undangan Digital tanpa modul Guestbook di lokasi. */
export function isInvitationOnly(ent: EventEntitlements): boolean {
  return ent.invitation === true && ent.guestbook === false
}

/** True untuk acara khusus Guestbook di lokasi tanpa Undangan Digital. */
export function isGuestbookOnly(ent: EventEntitlements): boolean {
  return ent.invitation === false && ent.guestbook === true
}

/** Cek apakah kuota aset masih mengizinkan penambahan aset media undangan. */
export function canAddInvitationAsset(
  currentAssetCount: number,
  entitlements: Pick<EventEntitlements, 'invitation' | 'max_assets'>,
): boolean {
  if (!entitlements.invitation) return false
  if (entitlements.max_assets === null) return true
  return currentAssetCount < entitlements.max_assets
}

export function remainingInvitationAssets(
  currentAssetCount: number,
  maxAssets: number | null,
): number | null {
  if (maxAssets === null) return null
  return Math.max(0, maxAssets - Math.max(0, currentAssetCount))
}

/**
 * Menghitung total aset media undangan yang terpasang pada `invitation_config`
 * (sampul, video latar, foto mempelai, galeri, foto kisah, latar desktop,
 * thumbnail WA, QRIS, video unggahan, musik unggahan, & aset lapisan 2.5D).
 */
export function countInvitationAssets(rawConfig: unknown): number {
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
    return 0
  }
  const cfg = rawConfig as Record<string, unknown>
  const urls = new Set<string>()
  const addUrl = (val: unknown) => {
    if (typeof val !== 'string') return
    const trimmed = val.trim()
    if (!trimmed) return
    // Abaikan placeholder bawaan lokal `/placeholder-bride-photo/...` agar tidak mengurangi kuota pengguna
    if (trimmed.startsWith('/placeholder-bride-photo/')) return
    urls.add(trimmed)
  }

  addUrl(cfg.desktopBackdropUrl)
  addUrl(cfg.waShareThumbnailUrl)

  const cover = (cfg.cover && typeof cfg.cover === 'object' ? cfg.cover : null) as Record<string, unknown> | null
  if (cover) {
    addUrl(cover.heroPhotoUrl)
    addUrl(cover.heroVideoUrl)
  }

  const couple = (cfg.couple && typeof cfg.couple === 'object' ? cfg.couple : null) as Record<string, unknown> | null
  if (couple) {
    const bride = couple.bride as Record<string, unknown> | null | undefined
    const groom = couple.groom as Record<string, unknown> | null | undefined
    addUrl(bride?.photoUrl)
    addUrl(groom?.photoUrl)
  }

  const story = (cfg.story && typeof cfg.story === 'object' ? cfg.story : null) as Record<string, unknown> | null
  if (story && Array.isArray(story.items)) {
    for (const item of story.items) {
      if (item && typeof item === 'object') {
        addUrl((item as Record<string, unknown>).photoUrl)
      }
    }
  }

  const gallery = (cfg.gallery && typeof cfg.gallery === 'object' ? cfg.gallery : null) as Record<string, unknown> | null
  if (gallery && Array.isArray(gallery.photos)) {
    for (const photo of gallery.photos) {
      if (photo && typeof photo === 'object') {
        addUrl((photo as Record<string, unknown>).url)
      }
    }
  }

  const video = (cfg.video && typeof cfg.video === 'object' ? cfg.video : null) as Record<string, unknown> | null
  if (video) {
    addUrl(video.uploadedUrl)
    addUrl(video.posterUrl)
  }

  const gift = (cfg.gift && typeof cfg.gift === 'object' ? cfg.gift : null) as Record<string, unknown> | null
  if (gift) {
    addUrl(gift.qrisImageUrl)
  }

  const music = (cfg.music && typeof cfg.music === 'object' ? cfg.music : null) as Record<string, unknown> | null
  if (music) {
    addUrl(music.audioUrl)
  }

  const customAssets = (cfg.customAssets && typeof cfg.customAssets === 'object'
    ? cfg.customAssets
    : null) as Record<string, unknown> | null
  if (customAssets) {
    addUrl(customAssets.bgTextureUrl)
    addUrl(customAssets.topArchUrl)
    addUrl(customAssets.sideLeftUrl)
    addUrl(customAssets.sideRightUrl)
    addUrl(customAssets.bottomOrnamentUrl)
    addUrl(customAssets.motionOverlayUrl)
  }

  return urls.size
}
