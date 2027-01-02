/** Tipe inti aplikasi. Semua rekaman bersumber dari Postgres dan memakai UUID. */
import type { EventEntitlements, PackagePreset } from '../lib/entitlements'
import type { GuestSessionScope } from '../lib/guestSession'

export type { EventEntitlements, GuestSessionScope, PackagePreset }

export interface Geometry {
  x: number
  y: number
  width: number
  height: number
  rotation: number
}

/** Tangga peran yang ditegakkan di database: registration < usher < customer_admin; `couple` terisolasi ke Portal Pengantin. */
export type Role = 'registration' | 'usher' | 'customer_admin' | 'couple'

export type AttendanceStatus = 'hadir' | 'belum_hadir' | 'tidak_hadir'
export type TableShape = 'round' | 'rect' | 'long'
export type AutoLayoutPreset = 'around' | 'two_sides' | 'one_side'
export type ChairKind = 'single' | 'sofa'
export type SeatedState = 'untracked' | 'duduk' | 'sedang_pergi'
export type FloorElementType = 'fasilitas' | 'area'
export type FloorBlockKind = 'stage' | 'entrance' | 'catering' | 'label' | 'custom'
export type RundownStatus = 'belum' | 'berlangsung' | 'selesai'
export type RundownRoleTarget = 'semua' | 'registration' | 'usher'
export type EventType = 'pernikahan' | 'acara_umum'
export type EventStatus = 'aktif' | 'arsip'
export type TenantStatus = 'active' | 'suspended'

export interface Tenant {
  id: string
  name: string
  status: TenantStatus
  maxEvents: number
  validUntil: string | null
}

export interface ModuleFlags {
  invitation: boolean
  album: boolean
  tips: boolean
}

export type InvitationVideoMode = 'none' | 'embed' | 'embed_and_upload'

/** Isi undangan digital (v1 lama + v2 Studio) yang disimpan di `events.invitation_config`. */
export interface InvitationConfig {
  coupleNames?: string
  eventDate?: string
  eventTime?: string
  venueName?: string
  venueAddress?: string
  mapsUrl?: string
  dressCode?: string
  welcomeNote?: string
  giftBankInfo?: string
  version?: number
  /** Thumbnail kustom pratinjau tautan WhatsApp; kosong/undefined memakai sampul potret. */
  waShareThumbnailUrl?: string
  /** Ukuran perkiraan (byte) thumbnail kustom hasil kompresi untuk lencana Admin. */
  waShareThumbnailBytes?: number
  /** Konfigurasi layar loading editorial undangan publik (opsional; default 'monogram'). */
  preloader?: {
    style?: 'monogram' | 'photo' | 'minimal' | 'off'
    label?: string
    photoUrl?: string | null
  }
  [key: string]: unknown
}

export type RsvpStatus = 'pending' | 'attending' | 'declined'
export type WaInviteStatus = 'unsent' | 'sent_manual' | 'queued' | 'sent_blast' | 'failed'
export type ModerationStatus = 'pending' | 'approved' | 'rejected'

export interface EventWish {
  id: string
  eventId: string
  guestId: string | null
  authorName: string
  message: string
  moderationStatus: ModerationStatus
  createdAt: string
  moderatedAt: string | null
  coupleReply?: string | null
  coupleRepliedAt?: string | null
}

export type GuestMergeRequestStatus = 'pending' | 'merged' | 'rejected'

export interface GuestMergeRequestRowPayload {
  clientRowId: string
  targetGuestId?: string | null
  action: 'add' | 'update' | 'delete'
  name: string
  title: string
  pax: number
  category: string
  tier: string
  phoneWa: string
  sessionScope?: GuestSessionScope
}

export interface GuestMergeSummary {
  inserted?: number
  updated?: number
  deleted?: number
  skipped?: number
  reason?: string | null
}

export interface GuestMergeRequest {
  id: string
  eventId: string
  submittedBy: string
  status: GuestMergeRequestStatus
  note: string | null
  rows: GuestMergeRequestRowPayload[]
  mergeSummary: GuestMergeSummary | null
  createdAt: string
  reviewedAt: string | null
  reviewedBy: string | null
}

export interface CoupleAccountSummary {
  id: string
  eventId: string
  contactEmail: string | null
  phone: string | null
  displayName: string
  active: boolean
  updatedAt: string
}

export interface MediaRetentionPolicy {
  defaultRetentionDays: number
  retentionWarningDays: number
  updatedAt: string | null
}

export interface EventRecord {
  id: string
  tenantId: string
  name: string
  date: string | null
  slug: string | null
  portalSlug: string | null
  eventCode: string | null
  type: EventType
  status: EventStatus
  packagePreset: PackagePreset
  entitlements: EventEntitlements
  moduleFlags: ModuleFlags
  invitationTemplate: string
  allowedInvitationTemplates: string[] | null
  maxInvitationPhotos: number | null
  maxAlbumPhotos: number | null
  invitationVideoMode: InvitationVideoMode | null
  invitationConfig: InvitationConfig
  waInviteTemplate: string | null
  waBlastQuota: number
  waBlastUsed: number
  welcomeBackdropUrls: string[]
  welcomeSlideshowSeconds: number
  seatedTrackingEnabled: boolean
  retentionDays: number | null
  expiresAt: string | null
  expiresAtManual: boolean
  isDemo: boolean
  mediaPurgedAt: string | null
  couplePhone: string | null
  coupleUserId: string | null
  createdAt: string
  updatedAt: string
}

export interface GuestCategory {
  id: string
  eventId: string
  name: string
  color: string
  sortOrder: number
  /** Kategori bertanda VIP mendapat sorotan khusus pada denah dan daftar tamu. */
  isVip: boolean
}

/**
 * Tipe tamu — dimensi wajib yang berdiri sendiri di samping kategori relasi.
 * Kategori menjawab "pihak siapa", tipe menjawab "seberapa penting kursinya"
 * (bawaan: VIP, Reguler, Umum). Setiap tamu wajib punya tepat satu tipe.
 */
export interface GuestTier {
  id: string
  eventId: string
  name: string
  color: string
  sortOrder: number
  /** Tipe yang terpilih otomatis pada formulir tamu & walk-in. */
  isDefault: boolean
  /** Tipe yang mendapat penekanan visual (bawaan: VIP). */
  isPriority: boolean
}

export interface Room {
  id: string
  eventId: string
  name: string
  sortOrder: number
}

export interface SeatTable extends Geometry {
  id: string
  eventId: string
  roomId: string | null
  name: string
  capacity: number
  shape: TableShape
  locked: boolean
  createdAt: string
  updatedAt: string
}

/** Satu dudukan pada kursi; diturunkan dari tabel chair_occupancy. */
export interface SeatSlot {
  guestId: string | null
  seatedState: SeatedState
  seatedUpdatedAt?: string
}

export interface Chair extends Geometry {
  id: string
  eventId: string
  roomId: string | null
  tableId: string | null
  label: string
  kind: ChairKind
  seatCount: number
  locked: boolean
  createdAt: string
  updatedAt: string
  /** Panjang selalu `seatCount`; diturunkan saat memuat data. */
  slots: SeatSlot[]
  /** Ringkasan dudukan pertama — diturunkan, bukan kolom database. */
  guestId: string | null
  seatedState: SeatedState
  seatedUpdatedAt?: string
}

export interface FloorBlock extends Geometry {
  id: string
  eventId: string
  roomId: string | null
  label: string
  elementType: FloorElementType
  kind: FloorBlockKind
  locked: boolean
  createdAt: string
  updatedAt: string
}

export interface Guest {
  id: string
  eventId: string
  title: string | null
  name: string
  peopleInvited: number
  categoryId: string | null
  /** Nama kategori yang sudah diselesaikan untuk tampilan & pencarian. */
  category?: string
  categoryColor?: string
  /** Tipe tamu (VIP/Reguler/Umum, dapat diubah admin). Wajib diisi. */
  tierId: string | null
  /** Nama tipe yang sudah diselesaikan untuk tampilan & pencarian. */
  tier?: string
  tierColor?: string
  tierIsPriority: boolean
  tableId: string | null
  areaId: string | null
  isVip: boolean
  attendanceStatus: AttendanceStatus
  note: string
  isWalkIn: boolean
  inviteToken: string
  phoneWa: string | null
  sessionScope: GuestSessionScope
  waInviteStatus: WaInviteStatus
  waSentAt: string | null
  rsvpStatus: RsvpStatus
  rsvpPax: number | null
  rsvpNote: string | null
  rsvpAt: string | null
  souvenirClaimed: boolean
  giftNote: string | null
  checkedInAt?: string | null
  createdAt: string
  updatedAt: string
  /** Diturunkan dari chair_occupancy, bukan kolom database. */
  chairIds: string[]
  seatedState: SeatedState
}

export interface Arrival {
  id: string
  eventId: string
  guestId: string
  peopleArrived: number
  arrivedAt: string
  createdByName: string
}

export interface RundownItem {
  id: string
  eventId: string
  startTime: string
  endTime: string
  title: string
  pic: string
  location: string
  roleTarget: RundownRoleTarget
  notes: string
  status: RundownStatus
  isImportant: boolean
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export interface StaffMember {
  id: string
  eventId: string
  name: string
  role: Extract<Role, 'registration' | 'usher'>
  active: boolean
  /** Penjaga tata letak denah: satu-satunya usher yang boleh mengubah geometri. */
  isLeadUsher: boolean
  /** PIN tampilan khusus admin instansi; `null` untuk staf lama sebelum migrasi. */
  pinDisplay: string | null
  createdAt: string
}

export interface AuditLogEntry {
  id: string
  eventId: string
  actorId: string | null
  actorName: string
  actorRole: string
  action: string
  targetType: string
  targetId: string | null
  summary: string
  createdAt: string
}

/** Penempatan satu dudukan kursi; sumber kebenaran "siapa duduk di mana". */
export interface ChairOccupancy {
  id: string
  eventId: string
  chairId: string
  slotIndex: number
  guestId: string
  seatedState: SeatedState
  seatedUpdatedAt: string | null
}

export interface GuestInput {
  title?: string | null
  name: string
  peopleInvited: number
  categoryId?: string | null
  tierId: string
  tableId: string | null
  areaId?: string | null
  note: string
  phoneWa?: string | null
  sessionScope?: GuestSessionScope
}

export interface RundownInput {
  startTime: string
  endTime?: string
  title: string
  pic?: string
  location?: string
  roleTarget?: RundownRoleTarget
  notes?: string
  status?: RundownStatus
  isImportant?: boolean
}

export interface ActiveSession {
  staffId: string | null
  staffName: string
  role: Role
  eventId: string
  tenantId: string
}

/** Metadata pasangan tablet ke acara — non-rahasia, disimpan di perangkat. */
export interface PairedDevice {
  tenantId: string
  eventId: string
  eventName: string
  /** Kode Acara aktif (untuk masuk ulang cepat / tampilan info perangkat). */
  eventCode?: string | null
  /** Mode masuk perangkat: `event_code` (langsung Pintu) atau `pin` (layar PIN staf). */
  authMode?: 'event_code' | 'pin'
}
